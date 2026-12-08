import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/speech/recognition.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const { createSpeechCapture } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

function harness() {
  let now = 0;
  let nextTimer = 0;
  const timers = new Map();
  const recognizers = [];
  const transcripts = [];
  const errors = [];
  const options = {
    lang: "es-ES",
    onTranscript: (text) => transcripts.push(text),
    onUnavailable: (reason) => errors.push(reason),
    schedule(callback, delayMs) {
      const id = ++nextTimer;
      timers.set(id, { at: now + delayMs, callback });
      return id;
    },
    cancel: (id) => timers.delete(id),
    createRecognition() {
      const recognition = {
        lang: "", continuous: false, interimResults: false,
        onresult: null, onerror: null, onend: null,
        starts: 0, stops: 0,
        start() { this.starts += 1; },
        stop() { this.stops += 1; },
      };
      recognizers.push(recognition);
      return recognition;
    },
  };
  return {
    capture: createSpeechCapture(options), options, recognizers, transcripts, errors,
    advance(ms) {
      const target = now + ms;
      while (true) {
        const next = [...timers].filter(([, task]) => task.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].callback();
      }
      now = target;
    },
    result(recognition, ...words) {
      recognition.onresult?.({ results: words.map((text) => ({ 0: { transcript: text }, isFinal: true })) });
    },
  };
}

test("uses the requested language and replaces interim hypotheses without duplicating words", async () => {
  const h = harness();
  h.capture.start();
  const r = h.recognizers[0];
  assert.equal(r.lang, "es-ES");
  assert.equal(r.continuous, true);
  assert.equal(r.interimResults, true);
  h.result(r, "Me gusta");
  h.result(r, "Me gusta cocinar.", "Porque me relaja.");
  assert.equal(h.transcripts.at(-1), "Me gusta cocinar. Porque me relaja.");
  const finished = h.capture.finish();
  r.onend();
  await finished;
});

test("joins natural recognition restarts in order and preserves each segment once", async () => {
  const h = harness();
  h.capture.start();
  const first = h.recognizers[0];
  h.result(first, "Me gusta cocinar.");
  const staleResult = first.onresult;
  first.onend();
  h.advance(199);
  assert.equal(h.recognizers.length, 1);
  h.advance(1);
  h.result(h.recognizers[1], "Aprendí con mi abuela.");
  staleResult({ results: [{ 0: { transcript: "stale words" } }] });
  assert.equal(h.transcripts.at(-1), "Me gusta cocinar. Aprendí con mi abuela.");
  const finished = h.capture.finish();
  h.recognizers[1].onend();
  await finished;
});

test("finish waits for delayed final words and shares one stop operation", async () => {
  const h = harness();
  h.capture.start();
  const r = h.recognizers[0];
  const finished = h.capture.finish();
  assert.equal(h.capture.finish(), finished);
  let resolved = false;
  finished.then(() => { resolved = true; });
  h.advance(1100);
  await Promise.resolve();
  assert.equal(resolved, false);
  h.result(r, "This final answer arrived after recording stopped.");
  r.onend();
  await finished;
  assert.equal(r.stops, 1);
  assert.equal(h.transcripts.at(-1), "This final answer arrived after recording stopped.");
  assert.equal(r.onresult, null);
  h.advance(5000);
  assert.equal(h.recognizers.length, 1);
});

test("finish is bounded and rejects callbacks that arrive after its timeout", async () => {
  const h = harness();
  h.capture.start();
  const r = h.recognizers[0];
  h.result(r, "Keep the available interim words.");
  const staleResult = r.onresult;
  const staleEnd = r.onend;
  const finished = h.capture.finish();
  h.advance(1500);
  await finished;
  staleResult({ results: [{ 0: { transcript: "Too late" } }] });
  staleEnd();
  assert.deepEqual(h.transcripts, ["Keep the available interim words."]);
  assert.deepEqual(h.errors, ["finalization-timeout"]);
  assert.equal(r.onend, null);
  h.capture.start();
  h.capture.resume();
  assert.equal(h.recognizers.length, 1);
});

test("a pause timeout marks the capture incomplete and cannot report again after disposal", async () => {
  const h = harness();
  h.capture.start();
  h.result(h.recognizers[0], "An unfinished thought");
  h.capture.pause();
  h.advance(1500);
  assert.deepEqual(h.errors, ["finalization-timeout"]);
  h.capture.resume();
  assert.equal(h.recognizers.length, 1);
  await h.capture.finish();
  h.capture.dispose();
  h.advance(5000);
  assert.deepEqual(h.errors, ["finalization-timeout"]);
});

test("immediate resume waits for the paused recognizer to end before starting another", async () => {
  const h = harness();
  h.capture.start();
  const first = h.recognizers[0];
  h.result(first, "Before the pause.");
  h.capture.pause();
  h.capture.resume();
  assert.equal(h.recognizers.length, 1);
  assert.equal(first.stops, 1);
  h.result(first, "Before the pause, finalized.");
  first.onend();
  h.advance(200);
  h.result(h.recognizers[1], "After resuming.");
  assert.equal(h.transcripts.at(-1), "Before the pause, finalized. After resuming.");
  const finished = h.capture.finish();
  h.recognizers[1].onend();
  await finished;
});

test("pause cancels a scheduled natural restart and finish does not start a new recognizer", async () => {
  const h = harness();
  h.capture.start();
  h.recognizers[0].onend();
  h.capture.pause();
  h.advance(5000);
  await h.capture.finish();
  assert.equal(h.recognizers.length, 1);
});

test("service failure reports unavailability without a restart loop or a stranded finish", async () => {
  const h = harness();
  h.capture.start();
  const r = h.recognizers[0];
  r.onerror({ error: "not-allowed" });
  h.advance(5000);
  await h.capture.finish();
  assert.deepEqual(h.errors, ["not-allowed"]);
  assert.equal(h.recognizers.length, 1);
  assert.equal(r.stops, 1);
});

test("dispose settles a pending finish and isolates a fresh learner capture", async () => {
  const h = harness();
  h.capture.start();
  const old = h.recognizers[0];
  const staleResult = old.onresult;
  const finished = h.capture.finish();
  h.capture.dispose();
  await finished;
  const next = createSpeechCapture(h.options);
  next.start();
  h.result(h.recognizers[1], "A fresh response.");
  staleResult({ results: [{ 0: { transcript: "Old response leaked" } }] });
  assert.deepEqual(h.transcripts, ["A fresh response."]);
  h.advance(5000);
  assert.equal(h.recognizers.length, 2);
  next.dispose();
});
