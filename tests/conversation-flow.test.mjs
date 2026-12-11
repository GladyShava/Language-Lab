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
const load = async (name) => import(await moduleUrl(new URL(`../lib/conversation/${name}.ts`, import.meta.url)));
const { MockConversationProvider } = await load("mock-engine");
const { countAnsweredResponses, assessResponse } = await load("response-assessment");
const { evaluateAdaptiveConversation } = await load("adaptive-rubric");
const { conversationRepairIntent } = await load("conversation-repair");
const { createConnectedAdaptivePrompt } = await load("adaptive-prompts");
const { findEnglishTopic } = await load("english-topics");
const provider = new MockConversationProvider();
let sequence = 0;
const turn = (role, text) => ({ id: `turn-${++sequence}`, role, text, sequence, occurredAt: "2026-12-11T12:00:00.000Z" });
const context = (turns) => ({ languagePackId: "lang_en_us_v1", localeTag: "en-US", objectiveId: "obj_en_warmup", timing: { plannedDurationMinutes: 15, remainingSeconds: 800 }, turns });
const introduction = "Hi Alex, my name is Maya. I will be your interviewer today. To begin, tell me about yourself.";
const actualIntroduction = "Hi, Maya. Thank you for interviewing me today. My name is Alex Morgan. I am 30 years old.";
const confusion = "I don’t know, but I think I don’t understand your question.";
const assertNatural = (question) => {
  assert.doesNotMatch(question, /[“”«»]|You began to address|my question was|need a little more detail|Hi, Maya|\bunderstand about\b/i);
};

test("uses the complete introduction and asks a comfortable question after name and age", async () => {
  const turns = [turn("coach", introduction), turn("learner", actualIntroduction)];
  const question = await provider.createFollowUp(context(turns));
  assert.match(question, /free time|enjoy doing/i);
  assertNatural(question);
  turns.push(turn("coach", question), turn("learner", confusion));
  const before = evaluateAdaptiveConversation(turns.slice(0, -1));
  const clarified = await provider.createFollowUp(context(turns));
  assert.match(clarified, /^Of course\..*(?:free time|for fun|activity.*enjoy)/i);
  assert.notEqual(clarified.replace(/^Of course\.\s*/, ""), question);
  assertNatural(clarified);
  const after = evaluateAdaptiveConversation(turns);
  assert.equal(after.turnsAnalyzed, before.turnsAnalyzed);
  assert.equal(after.overallScore, before.overallScore);
  assert.deepEqual(after.stageHistory, before.stageHistory);
  assert.equal(countAnsweredResponses(turns), 1);
});

test("recovers the exact persisted malformed-question trace and repeated clarification", async () => {
  const turns = [turn("coach", introduction), turn("learner", actualIntroduction), turn("coach", "What would you like me to understand about “Hi, Maya”?"), turn("learner", confusion)];
  const clarified = await provider.createFollowUp(context(turns));
  assert.match(clarified, /^Of course\..*free time/i);
  assertNatural(clarified);
  turns.push(turn("coach", clarified), turn("learner", "Could you say that more simply?"));
  const again = await provider.createFollowUp(context(turns));
  assertNatural(again);
  assert.match(again, /free time|for fun|activity.*enjoy/i);
  assert.equal(countAnsweredResponses(turns), 1);
  assert.equal(evaluateAdaptiveConversation(turns).turnsAnalyzed, 1);
});

test("repeats a meaningful question on request without treating the request as a new answer", async () => {
  const prompt = "What do you like taking photographs of, and why?";
  const turns = [turn("coach", prompt), turn("learner", "Sorry, could you repeat the question, please?")];
  assert.equal(conversationRepairIntent(turns[1].text), "repeat");
  const repeated = await provider.createFollowUp(context(turns));
  assert.equal(repeated, `Of course. ${prompt}`);
  turns.push(turn("coach", repeated), turn("learner", "Please repeat that."));
  assert.equal(await provider.createFollowUp(context(turns)), `Of course. ${prompt}`);
  assert.equal(countAnsweredResponses(turns), 0);
  assert.equal(evaluateAdaptiveConversation(turns).turnsAnalyzed, 0);
});

test("distinguishes current confusion from reported speech and substantive uncertainty", () => {
  for (const request of [confusion, "I don't understand your question.", "I don’t understand.", "What?", "What do you mean?", "Can you explain that?", "Could you say that more simply?", "Can you say that in a simpler way?"]) {
    assert.equal(conversationRepairIntent(request), "clarify", request);
    assert.notEqual(assessResponse("An unfamiliar question?", request).outcome, "answered");
  }
  for (const answer of [
    "At a restaurant I ordered in Spanish, but the server spoke quickly, so I asked her to repeat it slowly.",
    "I didn’t understand the question at the restaurant, so I asked the server to repeat it slowly.",
    "I don't know, but I would probably contact the supplier first and ask for a revised delivery date.",
    "I mean, my studies help me support international classmates. Another way to say it is that I learn by explaining ideas.",
  ]) assert.equal(conversationRepairIntent(answer), null, answer);
  assert.equal(conversationRepairIntent("Sorry, I didn’t catch that."), "repeat");
});

test("treats a complete past misunderstanding story as an answer and scores its substantive content", async () => {
  const answer = "I did not understand. My colleague explained his proposal again, and then we agreed on a plan.";
  const turns = [turn("coach", "Tell me about a disagreement you had on a project."), turn("learner", answer)];
  assert.equal(conversationRepairIntent(answer), null);
  assert.equal(countAnsweredResponses(turns), 1);
  assert.equal(evaluateAdaptiveConversation(turns).turnsAnalyzed, 1);
  const question = await provider.createFollowUp(context(turns));
  assert.match(question, /team|project|work|studies/i);
  assert.doesNotMatch(question, /^Of course\.|free time/i);
  assertNatural(question);
});

test("ignores courtesy and follows a later meaningful interest rather than an introductory label", async () => {
  const answer = "Hi, Maya. Thank you for meeting with me. My name is Alex and I am a student. I enjoy taking photographs of birds because I notice something different every day.";
  const question = await provider.createFollowUp(context([turn("coach", introduction), turn("learner", answer)]));
  assert.match(question, /photograph/i);
  assert.doesNotMatch(question, /work or studies|Hi, Maya|name is|that place/i);
  assertNatural(question);
});

const samples = [
  { name: "renting an apartment", topic: "housing", prompt: "What do you look for when choosing an apartment?", first: "I look at the commute first. I would rather have a smaller apartment close to work because I do not want to spend an hour driving each way.", second: "I toured an apartment that looked perfect online. When I visited after work, I realized the traffic was much heavier than expected. I drove the route during rush hour the next day and decided to keep looking.", expected: /apartment|rent|lease|home|commut|live closer/i },
  { name: "returning a damaged item", topic: "shopping", prompt: "Do you prefer shopping online or in person?", first: "I buy everyday items online, but I prefer to shop in person for clothes or furniture. I like to see how something fits before I pay for it.", second: "I ordered a desk for my apartment, and one of the legs arrived cracked. I took pictures and contacted the seller. They sent me a replacement leg, so I kept the rest of the desk.", expected: /shop|buy|purchas|customer|replacement|refund|order/i },
  { name: "organizing a community event", topic: "community-event", prompt: "What kinds of community events do you enjoy?", first: "I like outdoor markets and cultural festivals. I enjoy trying food from different places and talking to the people who make it.", second: "I helped plan a dinner for international students. A few days before the event, more people signed up than expected. We moved to a larger room and called the caterer about making larger quantities.", expected: /event|dinner|venue|room|cater|attend/i },
  { name: "handling a disagreement at work", topic: "teamwork", prompt: "What kind of work do you enjoy doing with a team?", first: "I enjoy projects where people bring different skills. I understood the process we were studying, and a teammate turned our data into charts that everyone could follow.", second: "A teammate wanted to finish the presentation before we verified our numbers. I thought we might have to rebuild the slides. We agreed to draft the layout first and leave the figures blank until we checked them.", expected: /team|project|disagree|work|studies/i },
  { name: "joining a language class", topic: "language-learning", prompt: "Which language would you like to learn, and why?", first: "I would like to improve my Spanish. I know enough to order food and ask for directions, but I would love to have a longer conversation.", second: "At a restaurant, I ordered in Spanish and understood the first question the server asked. Then she spoke much faster, and I lost track. I asked her to repeat it slowly and realized she was asking whether I wanted rice or fries.", expected: /language|Spanish|speak|speaking|class|lesson/i },
  { name: "dealing with a noisy neighbor", topic: "neighborhood", prompt: "What do you like about your neighborhood?", first: "My neighborhood is quiet during the week, and there is a grocery store close enough to walk to. I usually stop there on the way home for dinner ingredients.", second: "My upstairs neighbor played music late at night. I had to get up early for work, so I spoke to him the next afternoon. He moved his speaker away from the wall after I explained the bass kept me awake.", expected: /neighbo|noise|music|living|quiet/i },
  { name: "responding to a supplier delay", topic: "supplier", prompt: "How do you organize work when you have several deadlines?", first: "I start with tasks that other people are waiting on. If my teammate needs data from me to finish her report, I send it before polishing my own slides.", second: "We expected a supplier to send equipment dimensions before a layout review. When the drawings did not arrive, we used the meeting to confirm doorway widths and material routes. Once the supplier sent the drawings, we placed the equipment more quickly.", expected: /supplier|deliver|equipment|depend|late/i },
  { name: "changing a fitness routine", topic: "fitness", prompt: "What do you do to stay active?", first: "I like walking because I can fit it into most days. I also go to the gym a few mornings a week when my schedule allows.", second: "When I started working earlier, I missed my evening workouts because I was tired. I switched to shorter morning sessions and took walks after dinner on days I missed the gym.", expected: /exercise|gym|active|routine|workout/i },
  { name: "welcoming someone to a new country", topic: "moving", prompt: "What did you notice when you first moved to a new place?", first: "When I moved to Arizona, I was surprised by how far apart things were. A grocery store looked close on a map, but walking there in the summer heat was a different story.", second: "A classmate said we should get coffee sometime. I thought she was inviting me that week, so I waited for her to send a time. Later I asked whether she was free on Thursday, and we finally made plans.", expected: /new|mov|sett|adjust|unfamiliar|friend|social|invitation/i },
  { name: "using AI and other learning tools", topic: "learning-technology", prompt: "How do you use technology when learning something new?", first: "I watch a short demonstration first, then I try the task myself. If I get stuck, I look for an example dealing with the part I am struggling with.", second: "I used a voice recorder to practice a presentation. When I played it back, I realized my introduction was too long. I moved the explanation of the project into the first few sentences.", expected: /learn|tool|AI|record|practice|presentation/i },
];

for (const sample of samples) {
  test(`keeps the actual experience connected when ${sample.name}`, async () => {
    const turns = [turn("coach", sample.prompt), turn("learner", sample.first)];
    const firstQuestion = await provider.createFollowUp(context(turns));
    assertNatural(firstQuestion);
    turns.push(turn("coach", firstQuestion), turn("learner", sample.second));
    const next = await provider.createFollowUp(context(turns));
    assertNatural(next);
    assert.match(next, sample.expected);
    assert.notEqual(next, firstQuestion);
    const topic = findEnglishTopic(sample.second) ?? findEnglishTopic(sample.first);
    assert.equal(topic.id, sample.topic);
    const complication = createConnectedAdaptivePrompt("role_play", { currentStage: "Confident" }, sample.second, turns);
    const opinion = createConnectedAdaptivePrompt("opinion", { currentStage: "Confident" }, sample.second, turns);
    assert.match(complication, sample.expected);
    assert.match(opinion, sample.expected);
    assertNatural(complication);
    assertNatural(opinion);
  });
}

test("retains a real previous interest for a dependent answer without inventing a place", async () => {
  const turns = [turn("coach", introduction), turn("learner", "I enjoy cooking because making a meal helps me relax after a busy day."), turn("coach", "How did you learn to prepare a dish you enjoy?"), turn("learner", "My grandmother taught me when I was young, and I still remember her advice.")];
  const question = await provider.createFollowUp(context(turns));
  assert.match(question, /grandmother|cook/i);
  assert.doesNotMatch(question, /hometown|place|family tradition/i);
});

test("uses the actual coach question when a substantive answer leaves its topic implicit", async () => {
  const turns = [turn("coach", "What do you do to stay active?"), turn("learner", "I try to go for thirty minutes after dinner because it helps me relax.")];
  const question = await provider.createFollowUp(context(turns));
  assert.match(question, /exercise|routine|active|gym|workout/i);
  assert.doesNotMatch(question, /free time|work or studies|apartment/i);
  assertNatural(question);
});

test("expands short valid replies using their question without treating them as developed answers", async () => {
  for (const [prompt, answer, expected] of [
    ["What do you like taking photographs of, and why?", "I like birds because they are beautiful.", /photograph.*birds|birds.*photograph/i],
    ["What do you do to stay active?", "I go walking every day.", /exercise|routine|active/i],
    ["Tell me about a memorable event in your life.", "It was good.", /experience|event/i],
  ]) {
    const turns = [turn("coach", prompt), turn("learner", answer)];
    assert.notEqual(assessResponse(prompt, answer).outcome, "answered");
    const question = await provider.createFollowUp(context(turns));
    assert.match(question, expected);
    assert.doesNotMatch(question, /free time|work or studies/i);
    assert.equal(countAnsweredResponses(turns), 0);
    assertNatural(question);
  }
});

test("a developed new personal topic receives a connected follow-up even when the previous question concerned studies", async () => {
  const turns = [turn("coach", "What do you enjoy most about your work or studies, and why?"), turn("learner", "My hometown is a busy place near the mountains, with friendly neighborhoods, markets, and many outdoor activities.")];
  const question = await provider.createFollowUp(context(turns));
  assert.match(question, /place|hometown|neighbo|event/i);
  assert.doesNotMatch(question, /work or studies|free time/i);
  assertNatural(question);
});

test("keeps the Spanish cooking conversation adaptive after adding clarification handling", async () => {
  const turns = [turn("coach", "Cuéntame sobre ti.")];
  for (const answer of ["Soy estudiante.", "Me gusta cocinar.", "Porque me relaja."]) {
    turns.push(turn("learner", answer));
    const question = await provider.createFollowUp({ ...context(turns), languagePackId: "lang_es_es_v1", localeTag: "es-ES" });
    assert.match(question, answer === "Soy estudiante." ? /estudios|clases/ : /cocin|plato/);
    turns.push(turn("coach", question));
  }
});

test("offers a gentle next-topic bridge after exhausting a single interest without an adjacent loop", () => {
  const answer = "I enjoy taking photographs because light and patience help me capture everyday life.";
  const turns = [turn("learner", answer)];
  const questions = [];
  for (let index = 0; index < 35; index += 1) {
    const question = createConnectedAdaptivePrompt("description", { currentStage: "Confident" }, answer, turns);
    assert.notEqual(question, questions.at(-1));
    assertNatural(question);
    questions.push(question);
    turns.push(turn("coach", question), turn("learner", answer));
  }
  assert.ok(questions.some(question => /explore next|another side|talk about next|which interest/i.test(question)));
});
