import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/speech/response-transcript.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { resolveResponseTranscript, usableResponseText } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const recording = new Blob(["fictional recording"], { type: "audio/webm;codecs=opus" });

test("preserves browser words without an unnecessary transcription request", async () => {
  const text = await resolveResponseTranscript(recording, "es-ES", " Me gusta cocinar con mi abuela. ", async () => assert.fail("Browser transcript already available"));
  assert.equal(text, "Me gusta cocinar con mi abuela.");
});

test("transcribes the actual audio when the browser supplied no words", async () => {
  let requests = 0;
  const text = await resolveResponseTranscript(recording, "es-ES", "", async (url, options) => {
    requests++;
    assert.equal(url, "/api/transcription");
    assert.equal(options.method, "POST");
    assert.equal(options.body.get("localeTag"), "es-ES");
    const audio = options.body.get("audio");
    assert.equal(audio.name, "response.webm");
    assert.equal(await audio.text(), "fictional recording");
    return Response.json({ text: "Me gusta cocinar con mi abuela." });
  });
  assert.equal(text, "Me gusta cocinar con mi abuela.");
  assert.equal(requests, 1);
});

test("retries recovered placeholder recordings instead of treating the placeholder as speech", async () => {
  const text = await resolveResponseTranscript(recording, "en-US", "[Spoken response recorded. Automatic transcript unavailable.]", async () => Response.json({ text: "I enjoy taking photographs." }));
  assert.equal(text, "I enjoy taking photographs.");
  assert.equal(usableResponseText("..."), "");
  assert.equal(usableResponseText("我喜欢做饭。"), "我喜欢做饭。");
});

test("recovers the full recording when browser recognition stopped after an opening fragment", async () => {
  let requests = 0;
  const text = await resolveResponseTranscript(recording, "en-US", "I enjoy", async () => {
    requests++;
    return Response.json({ text: "I enjoy photography because it helps me notice small details." });
  }, true);
  assert.equal(requests, 1);
  assert.equal(text, "I enjoy photography because it helps me notice small details.");
  await assert.rejects(resolveResponseTranscript(recording, "en-US", "I enjoy", async () => Response.json({ text: " " }), true), /No words could be transcribed/);
});

test("does not produce a learner answer from empty or failed transcription", async () => {
  await assert.rejects(resolveResponseTranscript(recording, "en-US", "", async () => Response.json({ text: " " })), /No words could be transcribed/);
  await assert.rejects(resolveResponseTranscript(recording, "en-US", "", async () => Response.json({ error: "Transcription is temporarily unavailable." }, { status: 502 })), /temporarily unavailable/);
  await assert.rejects(resolveResponseTranscript(recording, "en-US", "", async () => new Response("Hosting error", { status: 502 })), /could not be transcribed/);
});

test("does not submit a transcript longer than the conversation API accepts", async () => {
  await assert.rejects(resolveResponseTranscript(recording, "en-US", "", async () => Response.json({ text: "a".repeat(4001) })), /too long/);
});
