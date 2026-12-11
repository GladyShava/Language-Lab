import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/conversation/conversation-repair.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const { conversationRepairIntent, lastMeaningfulQuestion, localizedRepairLead } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

test("keeps a complete past narrative after an ambiguous opening statement", () => {
  for (const response of [
    "I did not understand. My colleague explained his proposal again, and then we agreed on a plan.",
    "I didn't understand. I asked him to explain the proposal again, then we agreed on a plan.",
    "I did not understand. It was my first day at work, and yesterday my manager explained the process.",
    "I didn't catch that. The server explained the menu again and helped me choose a meal.",
    "What? My friend said we should go home, so I asked what had happened.",
    "At a restaurant I ordered in Spanish, but the server spoke quickly, so I asked her to repeat it slowly.",
  ]) assert.equal(conversationRepairIntent(response), null, response);
});

test("preserves current clarification and repeat requests across complete responses", () => {
  for (const response of [
    "I don’t know, but I think I don’t understand your question.",
    "I don't understand.",
    "I did not understand.",
    "I didn't understand. I was distracted by the noise.",
    "Sorry, I don’t understand. The question is too difficult for me.",
    "What?",
    "What do you mean?",
    "Could you explain that?",
    "I don't understand. Could you say that more simply?",
  ]) assert.equal(conversationRepairIntent(response), "clarify", response);
  for (const response of [
    "Sorry, I didn't catch that.",
    "Can you say that again?",
    "Please repeat the question.",
    "I didn't catch that. Could you repeat the question, please?",
  ]) assert.equal(conversationRepairIntent(response), "repeat", response);
});

test("a direct current request remains a request even when the learner also mentions a past experience", () => {
  const response = "Could you explain your question? I asked my colleague about this yesterday, but I am not sure what you are asking.";
  assert.equal(conversationRepairIntent(response), "clarify");
});

const locales = [
  { locale: "en-US", lead: "Of course.", question: "What do you enjoy doing in your free time?", repeat: "Could you repeat the question?", clarify: "I do not understand your question." },
  { locale: "es-ES", lead: "Claro.", question: "¿Qué te gusta hacer en tu tiempo libre?", repeat: "¿Puedes repetir la pregunta?", clarify: "No entiendo tu pregunta." },
  { locale: "fr-FR", lead: "Bien sûr.", question: "Qu’aimez-vous faire pendant votre temps libre ?", repeat: "Pouvez-vous répéter la question ?", clarify: "Je ne comprends pas votre question." },
  { locale: "ja-JP", lead: "もちろんです。", question: "自由な時間には何をするのが好きですか。", repeat: "もう一度言ってください。", clarify: "質問がわかりません。" },
  { locale: "zh-CN", lead: "当然可以。", question: "你空闲时喜欢做什么？", repeat: "请再说一遍。", clarify: "我不明白你的问题。" },
  { locale: "sn-ZW", lead: "Zvakanaka.", question: "Chii chaunofarira kuita kana wakasununguka?", repeat: "Ndapota dzokorora mubvunzo.", clarify: "Handinzwisisi mubvunzo." },
];

for (const { locale, lead, question, repeat, clarify } of locales) {
  test(`${locale} repair cycles retain the original question and one courtesy lead`, () => {
    assert.equal(localizedRepairLead(locale), lead);
    assert.equal(conversationRepairIntent(repeat, locale), "repeat");
    assert.equal(conversationRepairIntent(clarify, locale), "clarify");
    const turns = [{ role: "coach", text: question }];
    let reply;
    for (let cycle = 0; cycle < 4; cycle += 1) {
      turns.push({ role: "learner", text: repeat });
      reply = `${localizedRepairLead(locale)} ${lastMeaningfulQuestion(turns)}`;
      assert.equal(reply, `${lead} ${question}`);
      turns.push({ role: "coach", text: reply });
    }
    turns.push({ role: "coach", text: `${lead} ${lead} ${lead} ${question}` });
    assert.equal(lastMeaningfulQuestion(turns), question, "also repairs previously accumulated courtesy prefixes");
  });
}

test("still skips malformed legacy questions after removing their courtesy prefixes", () => {
  const question = "What do you enjoy doing in your free time?";
  const turns = [
    { role: "coach", text: question },
    { role: "learner", text: "Could you explain?" },
    { role: "coach", text: "Of course. Of course. What would you like me to understand about “Hi, Maya”?" },
  ];
  assert.equal(lastMeaningfulQuestion(turns), question);
  assert.equal(lastMeaningfulQuestion([{ role: "coach", text: "Claro. Explain «that place»." }]), question);
});

test("removes only known leading repair courtesies and keeps question content intact", () => {
  for (const question of [
    "What does the phrase Of course. mean to you?",
    "Of course planning a meal takes time, but what do you enjoy about it?",
    "What would you like to discuss next?",
  ]) assert.equal(lastMeaningfulQuestion([{ role: "coach", text: question }]), question);
  assert.equal(lastMeaningfulQuestion([{ role: "coach", text: "Of course. Claro. Bien sûr. What do you enjoy doing in your free time?" }]), "What do you enjoy doing in your free time?");
});
