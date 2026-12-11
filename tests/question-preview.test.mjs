import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/practice/question-preview.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const { getQuestionPreviewPrompt, questionPreviewInvitation } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

const openingPrompts = [
  ["en-US", "Tell me about yourself."],
  ["es-ES", "Cuéntame sobre ti."],
  ["fr-FR", "Parlez-moi de vous."],
  ["ja-JP", "あなた自身について教えてください。"],
  ["zh-CN", "请介绍一下你自己。"],
  ["sn-ZW", "Ndapota ndiudze nezvako."],
];

for (const [locale, first] of openingPrompts) {
  test(`${locale} starts with its existing introduction and cycles four distinct standalone prompts`, () => {
    assert.equal(getQuestionPreviewPrompt(locale, 0), first);
    const cycle = Array.from({ length: 4 }, (_, attempt) => getQuestionPreviewPrompt(locale, attempt));
    assert.equal(new Set(cycle).size, 4);
    for (const prompt of cycle) {
      assert.equal(typeof prompt, "string");
      assert.ok(prompt.trim().length > 0);
    }
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      assert.notEqual(getQuestionPreviewPrompt(locale, attempt), getQuestionPreviewPrompt(locale, attempt - 1));
      assert.equal(getQuestionPreviewPrompt(locale, attempt), cycle[attempt % 4]);
    }
  });
}

test("invalid attempts safely select the first question rather than an undefined prompt", () => {
  for (const [locale, first] of openingPrompts) {
    for (const attempt of [undefined, null, "1", -1, -4, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(getQuestionPreviewPrompt(locale, attempt), first);
    }
    assert.equal(typeof getQuestionPreviewPrompt(locale, Number.MAX_SAFE_INTEGER), "string");
  }
});

test("normalizes language tags and falls back to English for unsupported locales", () => {
  assert.equal(getQuestionPreviewPrompt(" ES_mx ", 2), getQuestionPreviewPrompt("es-ES", 2));
  assert.equal(getQuestionPreviewPrompt("fr-CA", 1), getQuestionPreviewPrompt("fr-FR", 1));
  assert.equal(getQuestionPreviewPrompt("zh-TW", 0), getQuestionPreviewPrompt("zh-CN", 0));
  assert.equal(getQuestionPreviewPrompt("", 0), "Tell me about yourself.");
  assert.equal(getQuestionPreviewPrompt("xx-XX", 3), getQuestionPreviewPrompt("en-US", 3));
  assert.equal(getQuestionPreviewPrompt("constructor", 0), "Tell me about yourself.");
});

test("uses the exact invitation without implying a saved transcript, evaluation, or report", () => {
  assert.equal(questionPreviewInvitation, "You can try another question, or, whenever you feel ready, select Begin full conversation to start practicing with me.");
});

test("English preview questions do not depend on an earlier answer", () => {
  const questions = Array.from({ length: 4 }, (_, attempt) => getQuestionPreviewPrompt("en-US", attempt));
  for (const question of questions) assert.doesNotMatch(question, /you (mentioned|said|described)|that (place|experience)|your (answer|response)/i);
});
