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

const { MockConversationProvider } = await import(await moduleUrl(new URL("../lib/conversation/mock-engine.ts", import.meta.url)));
const { countAnsweredResponses } = await import(await moduleUrl(new URL("../lib/conversation/response-assessment.ts", import.meta.url)));
const provider = new MockConversationProvider();
let sequence = 0;
const turn = (role, text) => ({ id: `repetition-${++sequence}`, role, text, sequence, occurredAt: "2026-12-11T18:00:00.000Z" });
const context = (turns, languagePackId = "lang_en_us_v1", localeTag = "en-US") => ({
  languagePackId, localeTag, objectiveId: "repetition-practice", turns,
  timing: { plannedDurationMinutes: 20, remainingSeconds: 1100 },
});
const normalized = question => question.normalize("NFKC").toLocaleLowerCase()
  .replace(/^(?:of course|claro|bien sûr|もちろんです|当然可以|zvakanaka)[.!。\s]+/u, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function conversation(answers, languagePackId = "lang_en_us_v1", localeTag = "en-US") {
  const settings = context([], languagePackId, localeTag);
  const opening = await provider.createOpeningTurn({ ...settings, participantName: "Alex" });
  const turns = [turn("coach", opening)];
  const questions = [];
  for (const answer of answers) {
    turns.push(turn("learner", answer));
    const question = await provider.createFollowUp(context(turns, languagePackId, localeTag));
    assert.ok(question.trim(), "Maya should ask a complete next question");
    const previous = turns.filter(item => item.role === "coach").find(item => normalized(item.text) === normalized(question));
    assert.ok(!previous, `Maya repeated a question after "${answer}": ${question}`);
    questions.push(question);
    turns.push(turn("coach", question));
  }
  return { turns, questions };
}

test("accepts a brief name-and-age introduction without repeatedly asking for the introduction", async () => {
  const { questions } = await conversation(["My name is Alex. I am 30 years old.", "I like reading.", "Mostly novels.", "They help me relax."]);
  assert.doesNotMatch(questions[0], /tell me about yourself|learn about you|details about you/i);
  assert.match(questions[0], /enjoy|free time|typical day|learn/i);
});

test("keeps short hobby answers moving after the ordinary expansion questions are exhausted", async () => {
  const { questions } = await conversation([
    "I like cooking.", "Mostly soup.", "With vegetables.", "My sister helps.",
    "We cook on Sundays.", "She cuts the carrots.", "I prepare the broth.", "We taste it together.",
    "Sometimes it needs salt.", "We add a little more.", "I enjoy sharing it.", "It takes about an hour.",
  ]);
  assert.ok(questions.slice(0, 4).every(question => /cook|meal|dish|food|soup|kitchen|prepare/i.test(question)), "Brief replies should keep their actual cooking context");
});

test("uses a learner's pets as conversation context instead of cycling through free-time questions", async () => {
  const { questions } = await conversation([
    "I have two dogs and I take them for a walk most evenings.",
    "They are energetic, so I give them time to explore our local park.",
    "One of them follows interesting smells while the other stays close to me.",
    "I adopted them together because I wanted them to keep each other company.",
    "At first they were nervous, but they became more comfortable after a few weeks.",
    "I keep their daily routine predictable so that they know what to expect.",
    "A difficult part was teaching them to wait calmly before crossing a road.",
    "I practised that slowly, and now our evening outings feel much easier.",
  ]);
  assert.match(questions[0], /dog|pet|animal|walk/i);
  assert.doesNotMatch(questions[0], /what do you enjoy doing in your free time/i);
});

test("does not restart a finite fallback bank when an unfamiliar interest continues", async () => {
  await conversation([
    "I enjoy origami because folding a flat sheet into a shape is satisfying.",
    "I usually choose a simple pattern first and practise making the folds accurately.",
    "Last weekend I tried a model that required more careful steps than usual.",
    "I misunderstood one instruction, so I unfolded part of the paper and tried again.",
    "That helped me notice how one small change can affect the final shape.",
    "I prefer practising slowly rather than rushing through a pattern and missing details.",
    "A useful next challenge would be following a diagram with fewer written instructions.",
    "I would compare my work with the diagram after every few folds.",
    "I sometimes give the finished shapes to friends who enjoy handmade objects.",
    "They often ask how the pattern works, so I explain the first few steps.",
  ]);
});

test("avoids returning to a previously used generic expansion after a long photography exchange", async () => {
  const answers = ["I enjoy photography."];
  for (let index = 0; index < 18; index++) answers.push([
    "I like birds.", "Near the lake.", "In the morning.", "The light changes.", "I wait patiently.", "I use my camera.",
  ][index % 6]);
  await conversation(answers);
});

test("continues a Spanish exchange beyond its finite cooking templates without repeating a question", async () => {
  const answers = ["Me gusta cocinar."];
  for (let index = 0; index < 18; index++) answers.push([
    "Preparo sopa.", "Con verduras.", "Mi hermana me ayuda.", "Cocinamos los domingos.", "Me relaja.", "Compartimos la comida.",
  ][index % 6]);
  const { questions } = await conversation(answers, "lang_es_es_v1", "es-ES");
  assert.ok(questions.slice(0, 4).every(question => /cocin|plato|comida|sopa/i.test(question)));
});

for (const [languagePackId, localeTag, answers] of [
  ["lang_fr_fr_v1", "fr-FR", ["J’aime lire.", "Des romans.", "Le soir.", "Chez moi.", "Avec du thé.", "Cela me détend."]],
  ["lang_ja_jp_v1", "ja-JP", ["料理です。", "スープです。", "野菜です。", "週末です。", "妹と。", "楽しいです。"]],
  ["lang_zh_cn_v1", "zh-CN", ["做饭。", "蔬菜汤。", "周末。", "和姐姐。", "在家。", "很开心。"]],
  ["lang_sn_zw_v1", "sn-ZW", ["Ndinofarira kuverenga.", "Manheru.", "Kumba.", "Nyaya pfupi.", "Ndega.", "Zvinondifadza."]],
]) {
  test(`${localeTag} does not repeat one fixed elaboration message for successive short answers`, async () => {
    await conversation(answers, languagePackId, localeTag);
  });
}

test("still repeats the current question when the learner explicitly asks for repetition", async () => {
  const prompt = "What do you enjoy about cooking with your sister?";
  const turns = [turn("coach", prompt), turn("learner", "Could you repeat the question, please?")];
  const before = countAnsweredResponses(turns.slice(0, -1));
  const repeated = await provider.createFollowUp(context(turns));
  assert.equal(normalized(repeated), normalized(prompt));
  assert.equal(countAnsweredResponses(turns), before);
  turns.push(turn("coach", repeated), turn("learner", "Please repeat that again."));
  assert.equal(normalized(await provider.createFollowUp(context(turns))), normalized(prompt));
});

test("a clarification rephrases the question and substantive answering then moves the exchange forward", async () => {
  const prompt = "What do you enjoy doing in your free time?";
  const turns = [turn("coach", prompt), turn("learner", "I don't understand your question.")];
  const clarified = await provider.createFollowUp(context(turns));
  assert.notEqual(normalized(clarified), normalized(prompt));
  assert.match(clarified, /enjoy|for fun|free time/i);
  turns.push(turn("coach", clarified), turn("learner", "I enjoy taking photographs because I like noticing changes in the light."));
  const next = await provider.createFollowUp(context(turns));
  assert.match(next, /photograph|light/i);
  assert.ok(![prompt, clarified].some(previous => normalized(previous) === normalized(next)));
});
