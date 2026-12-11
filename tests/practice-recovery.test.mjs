import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";

const [recoverySource, paceSource] = await Promise.all([
  readFile(new URL("../lib/practice/recovery.ts", import.meta.url), "utf8"),
  readFile(new URL("../lib/practice/pace.ts", import.meta.url), "utf8"),
]);
const paceCode = ts.transpileModule(paceSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const pace = await import(`data:text/javascript;base64,${Buffer.from(paceCode).toString("base64")}`);
const recoveryCode = ts.transpileModule(recoverySource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

const languagePack = {
  pack: { id: "lang_en_us_v1", localeTag: "en-US" },
  objectives: [{ id: "obj_en_warmup" }],
};

function snapshot() {
  return {
    sessionId: "recovery-session",
    languagePackId: languagePack.pack.id,
    localeTag: languagePack.pack.localeTag,
    objectiveId: languagePack.objectives[0].id,
    title: "Tell me about yourself",
    status: "active",
    turns: [{
      id: "opening-turn",
      role: "coach",
      text: "Tell me about yourself.",
      sequence: 1,
      occurredAt: "2026-12-10T15:00:00.000Z",
    }],
  };
}

function backup() {
  return {
    snapshot: snapshot(),
    mode: "memory",
    firstName: "Alex",
    participantKey: "anonymous-participant",
    practiceMinutes: 8,
    remainingSeconds: 431,
  };
}

function recoveryBrowser() {
  const entries = new Map();
  const localStorage = {
    getItem(key) { return entries.get(key) ?? null; },
    setItem(key, value) { entries.set(key, String(value)); },
  };
  const recoveryModule = { exports: {} };
  vm.runInNewContext(recoveryCode, {
    module: recoveryModule,
    exports: recoveryModule.exports,
    localStorage,
    structuredClone,
    require(specifier) {
      if (specifier === "./pace") return pace;
      if (specifier === "@/lib/language-packs/registry") {
        return { getLanguagePackDefinition: (id) => id === languagePack.pack.id ? languagePack : null };
      }
      throw new Error(`Unexpected recovery dependency: ${specifier}`);
    },
  }, { filename: "practice-recovery.cjs" });
  return { ...recoveryModule.exports, localStorage };
}

// Values cross a VM boundary; compare their persisted JSON representation.
const plain = (value) => JSON.parse(JSON.stringify(value));

for (const [practicePace, seconds] of [["slow", 10], ["medium", 5], ["fast", 0]]) {
  test(`restores ${practicePace} pace with ${seconds} preparation seconds after a save/read round trip`, () => {
    const browser = recoveryBrowser();
    const saved = { ...backup(), practicePace };
    assert.equal(browser.savePracticeBackup(saved), true);

    const recent = JSON.parse(browser.localStorage.getItem("opi_last_session"));
    assert.deepEqual(recent, { sessionId: saved.snapshot.sessionId, mode: "memory" });
    assert.equal(JSON.parse(browser.localStorage.getItem(`opi_session_${saved.snapshot.sessionId}`)).practicePace, practicePace);

    for (const restored of [browser.readPracticeBackup(), browser.readPracticeBackup(saved.snapshot.sessionId)]) {
      assert.deepEqual(plain(restored), saved);
      assert.equal(pace.preparationSecondsFor(restored.practicePace), seconds);
    }
  });
}

test("loads a pre-pace backup using the original ten-second preparation period", () => {
  const browser = recoveryBrowser();
  const legacy = backup();
  browser.localStorage.setItem(`opi_session_${legacy.snapshot.sessionId}`, JSON.stringify(legacy));
  browser.localStorage.setItem("opi_last_session", JSON.stringify({ sessionId: legacy.snapshot.sessionId, mode: legacy.mode }));

  const restored = browser.readPracticeBackup();
  assert.deepEqual(plain(restored), { ...legacy, practicePace: "slow" });
  assert.equal(pace.preparationSecondsFor(restored.practicePace), 10);
  assert.equal(Object.hasOwn(JSON.parse(browser.localStorage.getItem(`opi_session_${legacy.snapshot.sessionId}`)), "practicePace"), false);
});

test("invalid stored pace values fall back to ten seconds without losing the session", () => {
  const browser = recoveryBrowser();
  for (const invalid of [null, "", "FAST", "unexpected", 0, 5, 10, {}, []]) {
    const saved = { ...backup(), practicePace: invalid };
    assert.equal(browser.savePracticeBackup(saved), true);
    const restored = browser.readPracticeBackup(saved.snapshot.sessionId);
    assert.deepEqual(plain(restored), { ...saved, practicePace: "slow" });
    assert.equal(pace.preparationSecondsFor(restored.practicePace), 10);
  }
});

test("pace recovery retains an unsent response and its idempotent submission identity", () => {
  const browser = recoveryBrowser();
  for (const pendingResponse of ["I enjoy helping my classmates with their projects.", "[Spoken response recorded. Automatic transcript unavailable.]"]) {
    const saved = {
      ...backup(),
      practicePace: "fast",
      pendingResponse,
      pendingResponseId: "pending-response-attempt",
    };
    assert.equal(browser.savePracticeBackup(saved), true);
    const restored = browser.readPracticeBackup();
    assert.deepEqual(plain(restored), saved);
    assert.equal(restored.pendingResponse, pendingResponse);
    assert.equal(restored.pendingResponseId, saved.pendingResponseId);
    assert.equal(pace.preparationSecondsFor(restored.practicePace), 0);
  }
});

test("adding pace does not allow invalid recovery snapshots through validation", () => {
  const cases = [
    (value) => { value.localeTag = "es-ES"; },
    (value) => { value.languagePackId = "unknown-language"; },
    (value) => { value.objectiveId = "unknown-objective"; },
    (value) => { value.turns[0].sequence = 2; },
    (value) => { value.turns.push({ ...value.turns[0], sequence: 2 }); },
    (value) => { value.turns[0].occurredAt = "not-a-date"; },
    (value) => { value.sessionId = "different-session"; },
  ];
  for (const invalidate of cases) {
    const browser = recoveryBrowser();
    const invalid = { ...backup(), practicePace: "fast" };
    const expectedSessionId = invalid.snapshot.sessionId;
    invalidate(invalid.snapshot);
    browser.localStorage.setItem(`opi_session_${expectedSessionId}`, JSON.stringify(invalid));
    assert.equal(browser.readPracticeBackup(expectedSessionId), null);
  }
});

test("unreadable browser recovery data remains unavailable rather than inventing a session", () => {
  const browser = recoveryBrowser();
  assert.equal(browser.readPracticeBackup(), null);
  browser.localStorage.setItem("opi_last_session", "not-json");
  assert.equal(browser.readPracticeBackup(), null);
  browser.localStorage.setItem("opi_session_broken-session", "not-json");
  assert.equal(browser.readPracticeBackup("broken-session"), null);
});

test("a trial cannot overwrite a full conversation's recovery copy", () => {
  const browser = recoveryBrowser();
  const full = backup();
  assert.equal(browser.savePracticeBackup(full), true);
  const trial = { ...backup(), snapshot: { ...snapshot(), kind: "trial", sessionId: "trial-question" } };
  assert.equal(browser.savePracticeBackup(trial), false);
  assert.equal(browser.localStorage.getItem("opi_session_trial-question"), null);
  assert.deepEqual(plain(browser.readPracticeBackup()), { ...full, practicePace: "slow" });
});

test("trial snapshots cannot be recovered even if browser storage contains one", () => {
  const browser = recoveryBrowser();
  for (const status of ["active", "completed"]) {
    const trial = { ...backup(), snapshot: { ...snapshot(), kind: "trial", status } };
    assert.equal(browser.validateRecoverySnapshot(trial.snapshot), null);
    browser.localStorage.setItem(`opi_session_${trial.snapshot.sessionId}`, JSON.stringify(trial));
    assert.equal(browser.readPracticeBackup(trial.snapshot.sessionId), null);
  }
});
