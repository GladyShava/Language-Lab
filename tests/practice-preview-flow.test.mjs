import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";

const files = {
  page: "../app/practice/page.tsx",
  pace: "../lib/practice/pace.ts",
  recovery: "../lib/practice/recovery.ts",
  preview: "../lib/practice/question-preview.ts",
  transcript: "../lib/speech/response-transcript.ts",
  recordings: "../lib/practice/local-recordings.ts",
};
const compiled = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, path]) => {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  return [name, ts.transpileModule(source, {
    fileName: path,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText];
})));

const packs = [
  { pack: { id: "lang_en_us_v1", localeTag: "en-US", displayName: "English", nativeName: "English" }, objectives: [{ id: "obj_en_warmup", title: "Tell me about yourself" }] },
  { pack: { id: "lang_es_es_v1", localeTag: "es-ES", displayName: "Spanish", nativeName: "Español" }, objectives: [{ id: "obj_es_warmup", title: "Cuéntame sobre ti" }] },
];
const invitation = "You can try another question, or, whenever you feel ready, select Begin full conversation to start practicing with me.";

// Exercise the actual component and helpers, with browser APIs at the boundary.
// This renderer retains hook state and runs changed effects/cleanups; it never
// reads implementation text or reaches into the component's private state.
function practiceBrowser({ fullAnswers = [], fullQuestions = [] } = {}) {
  const slots = [];
  const timers = new Map();
  const writes = [];
  const requests = [];
  const navigation = [];
  const played = [];
  const captures = [];
  const backRegistrations = [];
  const practiceBackContext = {};
  let practiceBackAction = null;
  const registerPracticeBack = (update) => {
    practiceBackAction = typeof update === "function" ? update(practiceBackAction) : update;
    backRegistrations.push(practiceBackAction);
  };
  const objectUrls = new Map();
  const revoked = [];
  let databaseOpens = 0;
  let recognitionStarts = 0;
  let hook = 0;
  let dirty = true;
  let effects = [];
  let tree;
  let now = 100_000;
  let serial = 0;
  let fullResponseIndex = 0;
  const previous = {
    snapshot: { sessionId: "earlier-full", languagePackId: packs[0].pack.id, localeTag: "en-US", objectiveId: packs[0].objectives[0].id, title: "Earlier practice", status: "completed", turns: [] },
    mode: "memory",
    practicePace: "slow",
  };
  const stored = new Map([
    ["opi_last_session", JSON.stringify({ sessionId: previous.snapshot.sessionId, mode: "memory" })],
    ["opi_session_earlier-full", JSON.stringify(previous)],
  ]);
  const originalStorage = new Map(stored);
  const localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem(key, value) { writes.push({ key, value: String(value) }); stored.set(key, String(value)); },
    removeItem(key) { writes.push({ key, removed: true }); stored.delete(key); },
  };
  function schedule(callback, delay, interval = 0) {
    const id = ++serial;
    timers.set(id, { callback, at: now + delay, interval });
    return id;
  }
  const timeout = (callback, delay = 0) => schedule(callback, delay);
  const interval = (callback, delay) => schedule(callback, delay, delay);
  const cancel = (id) => timers.delete(id);
  const react = {
    useState(initial) {
      const index = hook++;
      slots[index] ??= { value: typeof initial === "function" ? initial() : initial };
      return [slots[index].value, (update) => {
        const next = typeof update === "function" ? update(slots[index].value) : update;
        if (!Object.is(next, slots[index].value)) { slots[index].value = next; dirty = true; }
      }];
    },
    useRef(initial) {
      const index = hook++;
      slots[index] ??= { value: { current: initial } };
      return slots[index].value;
    },
    useContext(context) {
      assert.equal(context, practiceBackContext, "the page reads its practice-back registration context");
      return registerPracticeBack;
    },
    useCallback(callback, dependencies) {
      const index = hook++;
      const previousCallback = slots[index];
      if (!previousCallback || dependencies.some((value, i) => !Object.is(value, previousCallback.dependencies[i]))) {
        slots[index] = { value: callback, dependencies };
      }
      return slots[index].value;
    },
    useEffect(callback, dependencies) {
      const index = hook++;
      const previousEffect = slots[index];
      const changed = !previousEffect || !dependencies || dependencies.some((value, i) => !Object.is(value, previousEffect.dependencies?.[i]));
      if (changed) {
        slots[index] = { dependencies, cleanup: previousEffect?.cleanup };
        effects.push(() => {
          slots[index].cleanup?.();
          slots[index].cleanup = callback();
        });
      }
    },
  };
  const jsx = (type, props) => typeof type === "function" ? type(props) : { type, props: props ?? {} };
  class Recorder {
    static isTypeSupported() { return true; }
    state = "inactive";
    mimeType = "audio/webm";
    start() { this.state = "recording"; }
    pause() { this.state = "paused"; }
    resume() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["synthetic spoken answer"], { type: this.mimeType }) });
      void this.onstop?.();
    }
  }
  class AudioDouble {
    constructor(url) { this.url = url; this.paused = true; }
    async play() {
      this.paused = false;
      played.push(objectUrls.get(this.url)?.speechText);
      this.onplay?.();
      await Promise.resolve();
      this.onended?.();
    }
    pause() { this.paused = true; }
  }
  class AudioContextDouble {
    state = "running";
    currentTime = 0;
    destination = {};
    async resume() { this.state = "running"; }
    async close() { this.state = "closed"; }
    createOscillator() { return { frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  }
  const fakeFetch = async (url, options = {}) => {
    const body = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
    requests.push({ url, method: options.method ?? "GET", body });
    if (url === "/api/speech") {
      const audio = new Blob(["synthetic Maya speech"], { type: "audio/mpeg" });
      audio.speechText = body.text;
      return { ok: true, blob: async () => audio };
    }
    if (url === "/api/practice" && body.action === "start") {
      const pack = packs.find((candidate) => candidate.pack.id === body.languagePackId);
      return { ok: true, json: async () => ({
        snapshot: { sessionId: "fresh-full-session", languagePackId: pack.pack.id, localeTag: pack.pack.localeTag, objectiveId: pack.objectives[0].id, title: pack.objectives[0].title, status: "active", turns: [{ id: "fresh-opening", role: "coach", sequence: 1, text: "A fresh full conversation begins here.", occurredAt: "2026-12-11T15:00:00.000Z" }] },
        storageMode: "memory",
      }) };
    }
    if (fullAnswers.length && url === "/api/transcription") {
      assert.ok(fullAnswers[fullResponseIndex], "Each recorded answer has its own transcript");
      return { ok: true, json: async () => ({ text: fullAnswers[fullResponseIndex] }) };
    }
    if (fullAnswers.length && url === "/api/practice" && body.action === "respond") {
      assert.equal(body.text, fullAnswers[fullResponseIndex]);
      const learner = { id: body.responseId, role: "learner", sequence: body.snapshot.turns.length + 1, text: body.text, occurredAt: "2026-12-11T15:01:00.000Z" };
      const coach = { id: `fresh-follow-up-${fullResponseIndex}`, role: "coach", sequence: learner.sequence + 1, text: fullQuestions[fullResponseIndex], occurredAt: "2026-12-11T15:01:01.000Z" };
      assert.ok(coach.text, "The practice endpoint returns a new question for this answer");
      fullResponseIndex++;
      return { ok: true, json: async () => ({ snapshot: { ...body.snapshot, turns: [...body.snapshot.turns, learner, coach] }, turns: [learner, coach], storageMode: "memory" }) };
    }
    if (fullAnswers.length && url === "/api/practice/recording") {
      return { ok: true, status: 201, headers: { get() { return null; } }, text: async () => JSON.stringify({ recording: { playbackUrl: `/recordings/${body.get("messageId")}` } }) };
    }
    throw new Error(`Unexpected request during trial: ${url}`);
  };
  class FakeDate extends Date { static now() { return now; } }
  const window = {
    localStorage,
    Audio: AudioDouble,
    setTimeout: timeout,
    clearTimeout: cancel,
    setInterval: interval,
    clearInterval: cancel,
    location: { assign: (url) => navigation.push(url) },
    speechSynthesis: { cancel() {}, pause() {}, resume() {} },
    SpeechRecognition: class {},
    confirm: () => true,
  };
  const cache = new Map();
  const aliases = {
    "@/lib/practice/pace": "pace",
    "./pace": "pace",
    "@/lib/practice/recovery": "recovery",
    "@/lib/practice/question-preview": "preview",
    "@/lib/speech/response-transcript": "transcript",
    "@/lib/practice/local-recordings": "recordings",
  };
  const context = vm.createContext({
    window, localStorage, fetch: fakeFetch, Blob, FormData, DOMException, structuredClone,
    Date: FakeDate, Audio: AudioDouble, AudioContext: AudioContextDouble, MediaRecorder: Recorder,
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } },
    indexedDB: { open() { databaseOpens += 1; throw new Error("Trial must not open recording storage"); } },
    crypto: { randomUUID: () => `generated-${++serial}` },
    URL: { createObjectURL(blob) { const url = `blob:preview-test-${++serial}`; objectUrls.set(url, blob); return url; }, revokeObjectURL(url) { revoked.push(url); objectUrls.delete(url); } },
    setTimeout: timeout, clearTimeout: cancel, setInterval: interval, clearInterval: cancel,
    console,
  });
  function requireModule(specifier) {
    if (specifier === "react") return react;
    if (specifier === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
    if (specifier === "next/link") return { __esModule: true, default: (props) => jsx("a", props) };
    if (specifier.endsWith("/PracticeBackContext")) return { PracticeBackContext: practiceBackContext };
    if (specifier === "@/lib/language-packs/registry") return {
      defaultLanguagePackId: packs[0].pack.id,
      listLanguagePackDefinitions: () => packs,
      getLanguagePackDefinition: (id) => packs.find((pack) => pack.pack.id === id) ?? null,
    };
    if (specifier === "@/lib/speech/browser-voice") return { loadBrowserVoices: async () => [], selectMayaVoice: () => null };
    if (specifier === "@/lib/speech/recognition") return {
      createSpeechCapture() {
        recognitionStarts += 1;
        return { start() {}, pause() {}, resume() {}, dispose() {}, finish: async () => {} };
      },
    };
    if (specifier === "@/lib/speech/recording") return {
      microphoneErrorMessage: (error) => error.message,
      async createMicrophoneRecording(options) {
        const stream = await options.getUserMedia();
        const recorder = options.createRecorder(stream);
        const capture = {
          recorder,
          start() { recorder.start(); },
          stopMeter() {},
          dispose() { recorder.state = "inactive"; },
          detectSpeech() { for (let sample = 0; sample < 5; sample += 1) options.onVoiceLevel?.(.15); },
        };
        captures.push(capture);
        return capture;
      },
    };
    const name = aliases[specifier];
    if (!name) throw new Error(`Unexpected practice dependency: ${specifier}`);
    return load(name);
  }
  function load(name) {
    if (cache.has(name)) return cache.get(name).exports;
    const loaded = { exports: {} };
    cache.set(name, loaded);
    const run = vm.runInContext(`(function(require, module, exports) {\n${compiled[name]}\n})`, context, { filename: files[name] });
    run(requireModule, loaded, loaded.exports);
    return loaded.exports;
  }
  const Component = load("page").default;
  function render() {
    let passes = 0;
    while (dirty) {
      assert.ok(passes++ < 100, "component effects must settle");
      dirty = false; hook = 0; effects = [];
      tree = Component();
      const pending = effects;
      effects = [];
      pending.forEach((effect) => effect());
    }
  }
  async function settle() {
    for (let microtask = 0; microtask < 20; microtask += 1) { render(); await Promise.resolve(); }
    render();
  }
  async function advance(milliseconds) {
    const end = now + milliseconds;
    let ticks = 0;
    while (true) {
      const next = [...timers.entries()].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      assert.ok(ticks++ < 200, "fake timers must make progress");
      now = next[1].at;
      if (next[1].interval) next[1].at += next[1].interval;
      else timers.delete(next[0]);
      next[1].callback();
      await settle();
    }
    now = end;
    await settle();
  }
  function nodes(node) {
    if (arguments.length === 0) node = tree;
    if (Array.isArray(node)) return node.flatMap((item) => nodes(item));
    if (!node || typeof node !== "object") return [];
    return [node, ...nodes(node.props?.children)];
  }
  function text(node) {
    if (Array.isArray(node)) return node.map(text).join("");
    if (node == null || typeof node === "boolean") return "";
    if (typeof node !== "object") return String(node);
    if ([true, "true"].includes(node.props?.["aria-hidden"])) return "";
    return text(node.props?.children);
  }
  const button = (label) => nodes().find((node) => node.type === "button" && text(node).trim() === label);
  function byId(id) { const node = nodes().find((candidate) => candidate.props.id === id); assert.ok(node, `control ${id} exists`); return node; }
  async function click(label) {
    const node = button(label);
    assert.ok(node, `button '${label}' exists; page: ${text(tree).slice(-1100)}`);
    assert.ok(!node.props.disabled, `button '${label}' is enabled`);
    await node.props.onClick?.({ preventDefault() {} });
    await settle();
  }
  async function until(predicate, description) {
    for (let step = 0; step < 100; step += 1) {
      await settle();
      if (predicate()) return;
      const next = [...timers.values()].sort((a, b) => a.at - b.at)[0];
      assert.ok(next, `${description}; no timer remains; page: ${text(tree).slice(-1100)}`);
      await advance(next.at - now);
    }
    assert.fail(`${description}; page: ${text(tree).slice(-1100)}`);
  }
  async function changeSettings({ firstName, languagePackId, minutes, pace }) {
    if (firstName !== undefined) byId("practice-first-name").props.onChange({ target: { value: firstName } });
    if (languagePackId !== undefined) byId("practice-language").props.onChange({ target: { value: languagePackId } });
    if (minutes !== undefined) byId("session-practice-duration").props.onChange({ target: { value: String(minutes) } });
    if (pace !== undefined) byId(`practice-pace-${pace}`).props.onChange();
    await settle();
  }
  async function continueSetup() {
    const form = nodes().find((node) => node.type === "form");
    assert.ok(form, "practice setup form exists");
    assert.ok(!button("Continue").props.disabled, "the settings are ready to continue");
    await form.props.onSubmit({ preventDefault() {} });
    await settle();
  }
  async function setup({ minutes = 13, pace = "medium", startTrial = true, languagePackId = packs[1].pack.id } = {}) {
    await settle();
    await changeSettings({ firstName: "Alex", languagePackId, minutes, pace });
    await continueSetup();
    if (!startTrial) return;
    for (let step = 0; step < 3; step += 1) await click("Next");
    await click("Try one question first");
  }
  async function sendTrial() {
    await until(() => button("Send Response")?.props.onClick && !button("Send Response").props.disabled, "trial microphone becomes ready");
    captures.at(-1).detectSpeech();
    await click("Send Response");
    await until(() => Boolean(button("Begin full conversation")), "trial finishes without transcription");
    await settle();
  }
  return {
    setup, changeSettings, continueSetup, sendTrial, click, settle, advance, until, button, byId, nodes, text,
    requests, writes, navigation, played, stored, originalStorage, captures, revoked, backRegistrations,
    get practiceBackAction() { return practiceBackAction; },
    async headerBack() {
      assert.equal(typeof practiceBackAction, "function", "the global Back button has a practice action registered");
      await practiceBackAction();
      await settle();
    },
    get tree() { return tree; },
    get databaseOpens() { return databaseOpens; },
    get recognitionStarts() { return recognitionStarts; },
    dispose() { slots.forEach((slot) => slot?.cleanup?.()); timers.clear(); },
  };
}

function assertUnsavedTrial(browser) {
  assert.deepEqual(browser.requests.filter((request) => request.url !== "/api/speech"), [], "trial only requests Maya's speech, never practice/transcription/recording/report endpoints");
  assert.deepEqual(browser.writes, [], "trial does not write localStorage");
  assert.deepEqual(browser.stored, browser.originalStorage, "previous full-session recovery remains untouched");
  assert.equal(browser.databaseOpens, 0, "trial never opens IndexedDB recording storage");
  assert.equal(browser.recognitionStarts, 0, "trial never starts browser transcription");
  assert.deepEqual(browser.navigation, [], "trial never opens a report or transcript route");
  assert.ok(!browser.nodes().some((node) => String(node.props.href ?? "").includes("transcript")), "trial exposes no transcript/report link");
}

test("trial speaks the invitation without saving, then begins a fresh full conversation with the chosen settings", async (t) => {
  const browser = practiceBrowser();
  t.after(() => browser.dispose());
  await browser.setup({ minutes: 13, pace: "medium" });
  assertUnsavedTrial(browser);
  await browser.sendTrial();
  assertUnsavedTrial(browser);
  assert.ok(browser.played.includes(invitation), "Maya audibly offers the two next steps");
  assert.match(browser.text(browser.tree), /You tried a question with Maya\./);
  assert.ok(browser.button("Begin full conversation"));
  assert.ok(browser.button("Try another question"));
  assert.ok(!browser.button("Download PDF report"));

  await browser.click("Begin full conversation");
  const starts = browser.requests.filter((request) => request.url === "/api/practice");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].body.action, "start");
  assert.equal(starts[0].body.languagePackId, packs[1].pack.id);
  assert.equal(starts[0].body.participantName, "Alex");
  assert.equal(starts[0].body.practiceMinutes, 13);
  assert.equal(starts[0].body.snapshot, undefined, "a full session does not reuse trial turns");
  const saved = JSON.parse(browser.stored.get("opi_session_fresh-full-session"));
  assert.equal(saved.snapshot.sessionId, "fresh-full-session");
  assert.equal(saved.snapshot.status, "active");
  assert.equal(saved.snapshot.turns.length, 1);
  assert.equal(saved.snapshot.turns[0].id, "fresh-opening");
  assert.equal(saved.practiceMinutes, 13);
  assert.equal(saved.practicePace, "medium");
  assert.equal(saved.remainingSeconds, 13 * 60);
  assert.ok(!browser.button("Try another question"), "full practice leaves trial completion state");
  assert.ok(browser.button("End Conversation"));
  assert.deepEqual(browser.navigation, []);
  assert.equal(browser.databaseOpens, 0);
});

test("trying another question replaces the temporary attempt and keeps both attempts unsaved", async (t) => {
  const browser = practiceBrowser();
  t.after(() => browser.dispose());
  await browser.setup({ minutes: 7, pace: "fast" });
  await browser.sendTrial();
  assertUnsavedTrial(browser);
  const firstQuestion = browser.played.find((speech) => speech !== invitation);
  assert.ok(firstQuestion);
  await browser.click("Try another question");
  assert.ok(!browser.button("Begin full conversation"));
  await browser.sendTrial();
  assertUnsavedTrial(browser);
  const questions = browser.played.filter((speech) => speech && speech !== invitation);
  assert.equal(questions.length, 2);
  assert.notEqual(questions[1], firstQuestion, "a new local prompt is spoken on retry");
  assert.equal(browser.played.filter((speech) => speech === invitation).length, 2);
  assert.equal(browser.captures.length, 2);
  assert.ok(browser.revoked.length > 0, "temporary recording/voice URLs are released between attempts");
});

function assertSettings(browser, { minutes, pace, languagePackId = packs[1].pack.id }) {
  assert.equal(browser.byId("practice-first-name").props.value, "Alex");
  assert.equal(browser.byId("practice-language").props.value, languagePackId);
  assert.equal(browser.byId("session-practice-duration").props.value, minutes);
  for (const option of ["slow", "medium", "fast"]) {
    assert.equal(browser.byId(`practice-pace-${option}`).props.checked, option === pace);
  }
}

test("the first instruction returns to editable settings and a full conversation uses the revised choices", async (t) => {
  const browser = practiceBrowser();
  t.after(() => browser.dispose());
  await browser.setup({ minutes: 13, pace: "medium", startTrial: false });
  assert.equal(typeof browser.practiceBackAction, "function");
  assert.ok(browser.button("Next"));
  await browser.click("Back to settings");
  assertSettings(browser, { minutes: 13, pace: "medium" });
  assert.equal(browser.practiceBackAction, null, "setup releases its instruction-only Back override");
  assert.deepEqual(browser.requests, []);
  assert.deepEqual(browser.writes, []);
  assert.deepEqual(browser.navigation, []);

  await browser.changeSettings({ minutes: 4, pace: "slow", languagePackId: packs[0].pack.id });
  await browser.continueSetup();
  assert.match(browser.text(browser.tree), /1 of 4/);
  for (let step = 0; step < 3; step += 1) await browser.click("Next");
  await browser.click("Start Conversation");

  const starts = browser.requests.filter((request) => request.url === "/api/practice");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].body.action, "start");
  assert.equal(starts[0].body.participantName, "Alex");
  assert.equal(starts[0].body.languagePackId, packs[0].pack.id);
  assert.equal(starts[0].body.practiceMinutes, 4);
  const saved = JSON.parse(browser.stored.get("opi_session_fresh-full-session"));
  assert.equal(saved.practicePace, "slow");
  assert.equal(saved.practiceMinutes, 4);
  assert.equal(saved.remainingSeconds, 4 * 60);
  assert.equal(browser.practiceBackAction, null, "the full conversation has no settings Back override");
});

test("the registered header Back action returns from a later instruction without losing setup values", async (t) => {
  const browser = practiceBrowser();
  t.after(() => browser.dispose());
  await browser.setup({ minutes: 17, pace: "fast", startTrial: false });
  await browser.click("Next");
  await browser.click("Next");
  assert.match(browser.text(browser.tree), /3 of 4/);
  assert.equal(typeof browser.practiceBackAction, "function");
  await browser.headerBack();

  assertSettings(browser, { minutes: 17, pace: "fast" });
  assert.equal(browser.practiceBackAction, null);
  assert.deepEqual(browser.navigation, [], "header Back edits in place instead of leaving practice");
  assert.deepEqual(browser.requests, []);
  assert.deepEqual(browser.writes, []);
  await browser.changeSettings({ minutes: 9, pace: "medium", languagePackId: packs[0].pack.id });
  await browser.continueSetup();
  assert.match(browser.text(browser.tree), /1 of 4/, "editing settings resets the instruction sequence");
  for (let step = 0; step < 3; step += 1) await browser.click("Next");
  await browser.click("Start Conversation");

  const starts = browser.requests.filter((request) => request.url === "/api/practice");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].body.languagePackId, packs[0].pack.id);
  assert.equal(starts[0].body.practiceMinutes, 9);
  const saved = JSON.parse(browser.stored.get("opi_session_fresh-full-session"));
  assert.equal(saved.practicePace, "medium");
  assert.equal(saved.practiceMinutes, 9);
  assert.equal(saved.remainingSeconds, 9 * 60);
  assert.equal(browser.practiceBackAction, null);
});

test("two full spoken responses play only their newly returned questions and use fresh response identifiers", async (t) => {
  const fullAnswers = ["My name is Alex.", "I am an engineer."];
  const fullQuestions = ["What do you enjoy doing in your free time?", "What do you enjoy about your work as an engineer?"];
  const browser = practiceBrowser({ fullAnswers, fullQuestions });
  t.after(() => browser.dispose());
  await browser.setup({ minutes: 5, pace: "fast", startTrial: false, languagePackId: packs[0].pack.id });
  for (let step = 0; step < 3; step++) await browser.click("Next");
  await browser.click("Start Conversation");
  for (const [index, question] of fullQuestions.entries()) {
    await browser.until(() => browser.button("Send Response")?.props.onClick && !browser.button("Send Response").props.disabled, "the full conversation microphone becomes ready");
    browser.captures.at(-1).detectSpeech();
    await browser.click("Send Response");
    await browser.until(() => browser.played.includes(question), "the current response receives its new spoken follow-up");
    await browser.advance(1000);
    const submissions = browser.requests.filter(request => request.url === "/api/practice" && request.body.action === "respond");
    assert.equal(submissions.length, index + 1);
    assert.equal(submissions[index].body.text, fullAnswers[index]);
    assert.equal(submissions[index].body.snapshot.turns.length, 1 + index * 2);
    assert.equal(browser.played.filter(text => text === question).length, 1, "Normal state updates must not replay Maya's question");
  }
  const submissions = browser.requests.filter(request => request.url === "/api/practice" && request.body.action === "respond");
  assert.notEqual(submissions[0].body.responseId, submissions[1].body.responseId, "A new learner answer must not be mistaken for a retry of the previous answer");
  assert.deepEqual(submissions[1].body.snapshot.turns.filter(turn => turn.role === "learner").map(turn => turn.text), [fullAnswers[0]]);
  assert.deepEqual(browser.played, ["A fresh full conversation begins here.", ...fullQuestions]);
  assert.equal(browser.requests.filter(request => request.url === "/api/transcription").length, 2);
  assert.equal(browser.requests.filter(request => request.url === "/api/practice/recording").length, 2);
  const saved = JSON.parse(browser.stored.get("opi_session_fresh-full-session"));
  assert.equal(saved.snapshot.turns.length, 5);
  assert.deepEqual(saved.snapshot.turns.filter(turn => turn.role === "learner").map(turn => turn.text), fullAnswers);
});
