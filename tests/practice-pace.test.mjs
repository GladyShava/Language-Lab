import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/practice/pace.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const { practicePaces, normalizePracticePace, preparationSecondsFor, schedulePreparationStep } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

function clock() {
  let now = 0;
  let nextId = 0;
  let scheduled = 0;
  const pending = new Map();
  return {
    get now() { return now; },
    get scheduled() { return scheduled; },
    get pending() { return pending; },
    schedule(callback, delay) {
      scheduled += 1;
      const id = ++nextId;
      pending.set(id, { at: now + delay, callback });
      return id;
    },
    cancel: (id) => pending.delete(id),
    advance(milliseconds) {
      const end = now + milliseconds;
      while (true) {
        const next = [...pending].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        pending.delete(next[0]);
        next[1].callback();
      }
      now = end;
    },
  };
}

function countdown(pace) {
  const timer = clock();
  let remaining = preparationSecondsFor(pace);
  let paused = false;
  let ready = 0;
  let cleanup;
  const renderStep = () => {
    cleanup?.();
    cleanup = schedulePreparationStep({
      remainingSeconds: remaining,
      paused,
      schedule: timer.schedule,
      cancel: timer.cancel,
      onTick(next) { remaining = next; renderStep(); },
      onReady() { ready += 1; },
    });
  };
  renderStep();
  return {
    timer,
    get remaining() { return remaining; },
    get ready() { return ready; },
    pause() { paused = true; renderStep(); },
    resume() { paused = false; renderStep(); },
  };
}

test("provides the requested Slow, Medium, and Fast preparation choices", () => {
  assert.deepEqual(practicePaces, [
    { value: "slow", label: "Slow", preparationSeconds: 10 },
    { value: "medium", label: "Medium", preparationSeconds: 5 },
    { value: "fast", label: "Fast", preparationSeconds: 0 },
  ]);
  assert.equal(preparationSecondsFor("fast"), 0);
  for (const value of [undefined, null, "", "unexpected", "FAST", 0, 5, 10, {}, []]) {
    assert.equal(normalizePracticePace(value), "slow");
    assert.equal(preparationSecondsFor(value), 10);
  }
});

for (const [pace, seconds] of [["slow", 10], ["medium", 5]]) {
  test(`${pace} starts once at ${seconds} seconds without an extra countdown delay`, () => {
    const h = countdown(pace);
    h.timer.advance(seconds * 1000 - 1);
    assert.equal(h.remaining, 1);
    assert.equal(h.ready, 0);
    h.timer.advance(1);
    assert.equal(h.remaining, 0);
    assert.equal(h.ready, 1);
    assert.equal(h.timer.pending.size, 0);
    h.timer.advance(5000);
    assert.equal(h.ready, 1);
  });
}

test("Fast is ready immediately without scheduling a preparation timeout", () => {
  const h = countdown("fast");
  assert.equal(h.ready, 1);
  assert.equal(h.timer.now, 0);
  assert.equal(h.timer.scheduled, 0);
});

test("pausing freezes the remaining preparation time and resumes from that value", () => {
  const h = countdown("medium");
  h.timer.advance(2000);
  assert.equal(h.remaining, 3);
  h.pause();
  h.timer.advance(20000);
  assert.equal(h.remaining, 3);
  assert.equal(h.ready, 0);
  h.resume();
  h.timer.advance(2999);
  assert.equal(h.ready, 0);
  h.timer.advance(1);
  assert.equal(h.ready, 1);
});

test("recovered Fast remains paused until resume, then starts without a delay", () => {
  const timer = clock();
  let ready = 0;
  const options = { remainingSeconds: preparationSecondsFor("fast"), paused: true, onTick() { assert.fail("Fast has no countdown"); }, onReady() { ready += 1; }, schedule: timer.schedule, cancel: timer.cancel };
  const cleanup = schedulePreparationStep(options);
  timer.advance(20000);
  assert.equal(ready, 0);
  assert.equal(timer.scheduled, 0);
  cleanup();
  schedulePreparationStep({ ...options, paused: false });
  assert.equal(ready, 1);
  assert.equal(timer.scheduled, 0);
});

test("cleanup prevents an already queued callback from changing the countdown", () => {
  const timer = clock();
  let ticks = 0;
  let ready = 0;
  const cleanup = schedulePreparationStep({ remainingSeconds: 1, paused: false, onTick() { ticks += 1; }, onReady() { ready += 1; }, schedule: timer.schedule, cancel: timer.cancel });
  const queued = [...timer.pending.values()][0].callback;
  cleanup();
  queued();
  timer.advance(5000);
  assert.equal(ticks, 0);
  assert.equal(ready, 0);
  assert.equal(timer.pending.size, 0);
});

test("one countdown step cannot tick twice even if an obsolete callback is repeated", () => {
  const timer = clock();
  const ticks = [];
  schedulePreparationStep({ remainingSeconds: 2, paused: false, onTick: (next) => ticks.push(next), onReady() { assert.fail("Not ready yet"); }, schedule: timer.schedule, cancel: timer.cancel });
  const queued = [...timer.pending.values()][0].callback;
  timer.advance(1000);
  queued();
  assert.deepEqual(ticks, [1]);
});
