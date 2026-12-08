import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/speech/recording.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const { createMicrophoneRecording, microphoneErrorMessage } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

function harness() {
  const track = { stops: 0, stop() { this.stops += 1; } };
  const stream = { getTracks: () => [track] };
  const recorder = {
    state: "inactive", starts: 0, stops: 0,
    ondataavailable: null, onstop: null, onerror: null,
    start(timeslice) { this.starts += 1; this.timeslice = timeslice; this.state = "recording"; },
    stop() { this.stops += 1; this.state = "inactive"; this.onstop?.(); },
  };
  const analyser = { fftSize: 512, getByteTimeDomainData: (levels) => levels.fill(160) };
  const context = {
    state: "running", closes: 0,
    close() { this.closes += 1; this.state = "closed"; return Promise.resolve(); },
    createAnalyser: () => analyser,
    createMediaStreamSource: () => ({ connect() {} }),
  };
  const levels = [];
  const timers = new Map();
  const options = {
    getUserMedia: async () => stream,
    createRecorder: (supplied) => { assert.equal(supplied, stream); return recorder; },
    createAudioContext: () => context,
    onVoiceLevel: (level) => levels.push(level),
    scheduleMeter: (callback, delayMs) => { assert.equal(delayMs, 100); timers.set(1, callback); return 1; },
    cancelMeter: (handle) => timers.delete(handle),
  };
  return { options, recorder, stream, track, context, analyser, levels, timers };
}

test("prepares without recording so handlers can be attached before start", async () => {
  const h = harness();
  const capture = await createMicrophoneRecording(h.options);
  assert.equal(capture.stream, h.stream);
  assert.equal(capture.recorder, h.recorder);
  assert.equal(h.recorder.starts, 0);
  assert.equal(h.timers.size, 0);
  capture.start();
  assert.equal(h.recorder.state, "recording");
  assert.equal(h.recorder.timeslice, 1000);
  h.timers.get(1)();
  assert.equal(h.levels[0], 0.25);
  capture.stopMeter();
  assert.equal(h.timers.size, 0);
  assert.equal(h.context.closes, 1);
  assert.equal(h.track.stops, 0);
  assert.equal(h.recorder.state, "recording");
  capture.dispose();
});

test("an unavailable AudioContext never prevents microphone recording", async () => {
  const h = harness();
  h.options.createAudioContext = () => { throw new Error("Audio analysis unavailable"); };
  const capture = await createMicrophoneRecording(h.options);
  capture.start();
  assert.equal(h.recorder.state, "recording");
  assert.equal(h.track.stops, 0);
  assert.equal(h.timers.size, 0);
  capture.dispose();
});

test("an analyser setup failure closes its context but leaves recording usable", async () => {
  const h = harness();
  h.context.createAnalyser = () => { throw new Error("Cannot analyse this stream"); };
  const capture = await createMicrophoneRecording(h.options);
  capture.start();
  assert.equal(h.context.closes, 1);
  assert.equal(h.recorder.state, "recording");
  assert.equal(h.track.stops, 0);
  capture.dispose();
});

test("recorder construction failure releases the acquired microphone", async () => {
  const h = harness();
  const failure = new DOMException("Unsupported recorder", "NotSupportedError");
  h.options.createRecorder = () => { throw failure; };
  await assert.rejects(createMicrophoneRecording(h.options), (error) => error === failure);
  assert.equal(h.track.stops, 1);
  assert.equal(h.timers.size, 0);
  assert.equal(h.context.closes, 0);
});

test("an analyser read failure stops only the optional meter", async () => {
  const h = harness();
  h.analyser.getByteTimeDomainData = () => { throw new Error("Analysis interrupted"); };
  const capture = await createMicrophoneRecording(h.options);
  capture.start();
  assert.doesNotThrow(() => h.timers.get(1)());
  assert.equal(h.timers.size, 0);
  assert.equal(h.context.closes, 1);
  assert.equal(h.recorder.state, "recording");
  assert.equal(h.track.stops, 0);
  capture.dispose();
});

test("start failure releases resources without triggering the caller's stop handler", async () => {
  const h = harness();
  const failure = new DOMException("The recorder failed", "NotReadableError");
  let stopped = 0;
  h.recorder.onstop = () => { stopped += 1; };
  h.recorder.start = function () { this.state = "recording"; throw failure; };
  const capture = await createMicrophoneRecording(h.options);
  assert.throws(() => capture.start(), (error) => error === failure);
  assert.equal(h.track.stops, 1);
  assert.equal(h.recorder.stops, 1);
  assert.equal(h.timers.size, 0);
  assert.equal(stopped, 0);
  capture.dispose();
  assert.equal(h.track.stops, 1);
});

test("permission denial propagates without constructing a recorder", async () => {
  const h = harness();
  const failure = new DOMException("Denied", "NotAllowedError");
  h.options.getUserMedia = async () => { throw failure; };
  h.options.createRecorder = () => { assert.fail("No recorder should be constructed"); };
  await assert.rejects(createMicrophoneRecording(h.options), (error) => error === failure);
  assert.equal(h.track.stops, 0);
});

test("dispose before start releases the microphone and prevents later recording", async () => {
  const h = harness();
  const capture = await createMicrophoneRecording(h.options);
  capture.dispose();
  assert.equal(h.track.stops, 1);
  assert.throws(() => capture.start(), /no longer available/);
  assert.equal(h.recorder.starts, 0);
});

test("microphone failures have distinct permission, device, and recording messages", () => {
  assert.match(microphoneErrorMessage({ name: "NotAllowedError" }), /permission.*blocked/i);
  assert.match(microphoneErrorMessage({ name: "NotFoundError" }), /no microphone.*found/i);
  assert.match(microphoneErrorMessage({ name: "NotReadableError" }), /close other apps/i);
  assert.match(microphoneErrorMessage({ name: "NotSupportedError" }), /browser cannot record/i);
  assert.match(microphoneErrorMessage({ name: "AbortError" }), /interrupted/i);
  assert.match(microphoneErrorMessage(new Error("Unexpected")), /voice recorder could not start/i);
});
