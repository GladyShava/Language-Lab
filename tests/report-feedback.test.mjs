import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const moduleUrls = new Map();
async function moduleUrl(url) {
  if (moduleUrls.has(url.href)) return moduleUrls.get(url.href);
  const loading = (async () => {
    const source = await readFile(url, "utf8");
    let { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
    for (const match of [...outputText.matchAll(/from\s+["'](\.[^"']+)["']/g)]) {
      const imported = await moduleUrl(new URL(`${match[1]}.ts`, url));
      outputText = outputText.replaceAll(`"${match[1]}"`, JSON.stringify(imported)).replaceAll(`'${match[1]}'`, JSON.stringify(imported));
    }
    return `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
  })();
  moduleUrls.set(url.href, loading);
  return loading;
}

const { createConversationFeedback } = await import(await moduleUrl(new URL("../lib/report/conversation-feedback.ts", import.meta.url)));
let sequence = 0;
const turn = (role, text) => ({ id: `report-turn-${++sequence}`, role, text, sequence, occurredAt: "2026-12-11T12:00:00.000Z" });
const review = (answer, localeTag = "en-US", question = "Tell me about yourself.") => createConversationFeedback([turn("coach", question), turn("learner", answer)], localeTag);
const normalized = value => value.replace(/\s+/g, " ").trim();

test("keeps CJK source glyph boundaries aligned for portable TrueType PDF subsets", async () => {
  const bytes = await readFile(new URL("../public/fonts/noto-cjk-report.ttf", import.meta.url));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = new Map();
  for (let index = 0; index < view.getUint16(4); index++) {
    const position = 12 + index * 16;
    const tag = bytes.toString("ascii", position, position + 4);
    tables.set(tag, { offset: view.getUint32(position + 8), length: view.getUint32(position + 12) });
  }
  const format = view.getInt16(tables.get("head").offset + 50);
  assert.ok(format === 0 || format === 1);
  const glyphs = view.getUint16(tables.get("maxp").offset + 4);
  assert.equal(glyphs, 65535, "The prepared font should retain the original font's glyph coverage");
  const loca = tables.get("loca");
  const entrySize = format ? 4 : 2;
  assert.ok(loca.length >= (glyphs + 1) * entrySize);
  let oddOffsets = 0;
  for (let index = 0; index <= glyphs; index++) {
    const position = loca.offset + index * entrySize;
    const offset = format ? view.getUint32(position) : view.getUint16(position) * 2;
    if (offset % 2) oddOffsets++;
  }
  assert.equal(oddOffsets, 0, "Odd glyph boundaries are truncated when fontkit creates short-loca PDF subsets, silently losing visible glyphs");
});

function assertSourceEvidence(feedback, sourceAnswers) {
  const originals = sourceAnswers.map(normalized);
  for (const quote of [...feedback.strengths.map(item => item.quote), feedback.focus?.quote, feedback.improvedAnswer?.original].filter(Boolean)) {
    assert.ok(originals.some(answer => answer.includes(normalized(quote))), `Evidence must be a verbatim learner excerpt: ${quote}`);
  }
  assert.ok(feedback.strengths.length <= 2);
  assert.ok(feedback.nextStep?.trim(), "Each review should give one usable next action");
  assert.notEqual(feedback.nextStep, feedback.focus?.text, "The task should add a concrete action rather than repeat the focus");
  assert.equal(new Set(feedback.strengths.map(item => item.text)).size, feedback.strengths.length);
  for (const key of ["overallScore", "currentStage", "score", "rating", "dimensions"]) assert.ok(!(key in feedback));
}

test("uses source excerpts and a meaning-preserving improved answer", () => {
  const answer = "Hi Maya. Um, I do not work in banking. I work in manufacturing. I have 2 years of experience.";
  const feedback = review(answer);
  assert.equal(feedback.answersReviewed, 1);
  assertSourceEvidence(feedback, [answer]);
  assert.ok(feedback.improvedAnswer);
  const improved = feedback.improvedAnswer.revised;
  assert.match(improved, /do not work in banking/i);
  assert.match(improved, /manufacturing/i);
  assert.match(improved, /2 years/);
  assert.doesNotMatch(improved, /Zimbabwe|Canada|engineer|university|manager|because/i);
  assert.equal(feedback.improvedAnswer.changed, true, "Removable greetings and fillers offer a real wording improvement");
  assert.notEqual(normalized(improved), normalized(answer));
});

test("does not invent a reason or a personal story when a short answer is already clear", () => {
  const answer = "I enjoy reading.";
  const feedback = review(answer, "en-US", "What do you enjoy doing?");
  assertSourceEvidence(feedback, [answer]);
  assert.ok(feedback.improvedAnswer);
  assert.equal(feedback.improvedAnswer.revised, answer);
  assert.equal(feedback.improvedAnswer.changed, false);
  assert.doesNotMatch(feedback.improvedAnswer.revised, /because|every|friends|family|relax|child/i);
});

test("gives an introduction a useful next activity instead of asking for a reason for a name or age", () => {
  const feedback = review("My name is Alex. I am 30 years old.");
  assert.match(feedback.nextStep, /activity.*enjoy/i);
  assert.doesNotMatch(feedback.nextStep, /reason|why.*30|why.*name/i);
});

test("does not treat a dangling or metalinguistic because as evidence of giving a reason", () => {
  for (const answer of ["I like soup because.", "I learned the word because in my language class."]) {
    const feedback = review(answer);
    assert.ok(!feedback.strengths.some(item => /reason or result/.test(item.text)));
    assert.doesNotMatch(feedback.focus.text, /given a reason|gives a reason/i);
  }
});

test("retains both predicates when a repeated sentence opening contains quoted speech", () => {
  const answer = 'I like when people say "I am ready". I like asking them what they mean.';
  const feedback = review(answer);
  assertSourceEvidence(feedback, [answer]);
  assert.match(feedback.improvedAnswer.revised, /I like when people say "I am ready"/);
  assert.match(feedback.improvedAnswer.revised, /I like asking them what they mean/);
});

test("does not infer employment from a negative or aspirational statement", () => {
  for (const answer of ["I do not work.", "I hope to work in banking someday."]) {
    const feedback = review(answer);
    assert.doesNotMatch(feedback.nextStep, /activity from the work|your job|your work/i);
  }
});

test("anchors the next task in meaningful content after greetings and hesitation", () => {
  const answer = "Hi Maya. Um, I enjoy photography because it helps me notice small details in everyday life. For example, last Sunday I photographed birds in the park. First I waited by the lake, then I tried changing the angle.";
  const feedback = review(answer, "en-US", "Tell me about an activity you enjoy.");
  assertSourceEvidence(feedback, [answer]);
  assert.doesNotMatch(feedback.nextStep, /Hi Maya|\bUm\b|thank you/i);
  assert.match(feedback.nextStep, /photography|notice small details/i);
});

test("retains dates, quantities, negation, and uncertainty in the selected answer", () => {
  const answer = "Um, I think I moved in 2021, not 2020. I do not have children. I have 3 siblings.";
  const feedback = review(answer);
  assertSourceEvidence(feedback, [answer]);
  const improved = feedback.improvedAnswer.revised;
  assert.match(improved, /I think/i);
  assert.match(improved, /2021, not 2020/);
  assert.match(improved, /do not have children/i);
  assert.match(improved, /3 siblings/);
});

test("does not remove a grammatical auxiliary while joining repeated sentence openings", () => {
  const answer = "I have a bicycle. I have ridden it for 2 years.";
  const feedback = review(answer);
  assertSourceEvidence(feedback, [answer]);
  assert.match(feedback.improvedAnswer.revised, /have ridden/);
  assert.doesNotMatch(feedback.improvedAnswer.revised, /have a bicycle and ridden/);
});

test("does not erase repeated sentences that may describe repeated actions", () => {
  const answer = "Um, I knocked. I knocked. Then I waited outside.";
  const feedback = review(answer, "en-US", "What happened when you arrived?");
  assertSourceEvidence(feedback, [answer]);
  assert.equal((feedback.improvedAnswer.revised.match(/I knocked\./g) ?? []).length, 2);
});

test("ties evidence and the next task to the actual response rather than copying one generic review", () => {
  const short = review("I like football.", "en-US", "What do you enjoy doing?");
  const developedAnswer = "I enjoy cooking because it helps me relax. For example, last Sunday I prepared soup with my sister and we tried a new recipe.";
  const developed = review(developedAnswer, "en-US", "What do you enjoy doing?");
  assertSourceEvidence(short, ["I like football."]);
  assertSourceEvidence(developed, [developedAnswer]);
  assert.notEqual(short.nextStep, developed.nextStep);
  assert.ok(developed.strengths.some(item => /because|For example/.test(item.quote)), "An observed strength should point to the learner's actual supporting detail");
});

test("excludes clarification and repetition requests from performance evidence", () => {
  const answer = "I like photography because I enjoy noticing light and colour.";
  const requests = ["I don't understand your question.", "Could you repeat the question, please?"];
  const feedback = createConversationFeedback([
    turn("coach", "What do you enjoy doing?"), turn("learner", requests[0]),
    turn("coach", "What do you like doing for fun?"), turn("learner", requests[1]),
    turn("coach", "What do you like doing for fun?"), turn("learner", answer),
  ], "en-US");
  assert.equal(feedback.answersReviewed, 1);
  assertSourceEvidence(feedback, [answer]);
  assert.doesNotMatch(JSON.stringify(feedback), /don't understand your question|repeat the question/i);
});

test("retains a genuine story about a past misunderstanding as a substantive answer", () => {
  const answer = "I did not understand. My colleague explained his proposal again, and then we agreed on a plan.";
  const feedback = review(answer, "en-US", "Tell me about a disagreement at work.");
  assert.equal(feedback.answersReviewed, 1);
  assertSourceEvidence(feedback, [answer]);
});

test("reports insufficient evidence honestly without turning a saved session into a strength", () => {
  for (const turns of [[], [turn("coach", "Tell me about yourself.")], [turn("coach", "What do you enjoy doing?"), turn("learner", "Could you repeat the question?")]]) {
    const feedback = createConversationFeedback(turns, "en-US");
    assert.equal(feedback.answersReviewed, 0);
    assert.deepEqual(feedback.strengths, []);
    assert.ok(feedback.evidenceNote);
    assert.ok(!feedback.improvedAnswer);
    assert.doesNotMatch(JSON.stringify(feedback), /answered.*directly|supported your ideas|session has been saved/i);
  }
});

test("preserves accented Spanish content and personal facts in the practice version", () => {
  const answer = "Hola Maya. Eh, estudio administración porque me interesa trabajar con otras personas. No tengo hijos y tengo 2 hermanas.";
  const feedback = review(answer, "es-ES", "¿Qué estudias y por qué?");
  assertSourceEvidence(feedback, [answer]);
  const improved = feedback.improvedAnswer.revised;
  assert.match(improved, /administración/);
  assert.match(improved, /porque me interesa trabajar con otras personas/);
  assert.match(improved, /No tengo hijos/i);
  assert.match(improved, /2 hermanas/);
  assert.doesNotMatch(improved, /universidad|Madrid|empresa|ingenier/);
});

for (const [locale, answer] of [
  ["ja-JP", "私は料理が好きです。週末は妹とスープを作ります。"],
  ["zh-CN", "我喜欢做饭，因为做饭让我放松。我有两个姐姐。"],
]) {
  test(`preserves ${locale} characters and uses a conservative practice version`, () => {
    const feedback = review(answer, locale);
    assert.equal(feedback.answersReviewed, 1);
    assertSourceEvidence(feedback, [answer]);
    assert.equal(feedback.improvedAnswer.revised, answer);
    assert.equal(feedback.improvedAnswer.changed, false);
  });
}
