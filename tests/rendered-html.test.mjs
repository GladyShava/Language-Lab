import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

async function render(pathname) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${pathname}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${pathname}`, { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

async function loadWorker(label) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${label}`);
  return (await import(workerUrl.href)).default;
}

const runtimeEnv = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
const runtimeContext = { waitUntil() {}, passThroughOnException() {} };

// Read the glyphs actually drawn by pdf-lib, using each embedded font's
// ToUnicode map. This catches missing/garbled learner excerpts as well as a
// PDF that is syntactically valid but omits the promised feedback.
async function practicePdfText(bytes) {
  const { PDFDocument, PDFDict, PDFName, PDFArray, decodePDFRawStream } = await import("pdf-lib");
  const document = await PDFDocument.load(bytes);
  const text = [];
  for (const page of document.getPages()) {
    const fonts = page.node.Resources().lookup(PDFName.of("Font"), PDFDict);
    const maps = new Map();
    for (const [name, reference] of fonts.entries()) {
      const font = document.context.lookup(reference, PDFDict);
      const toUnicode = font.get(PDFName.of("ToUnicode"));
      if (!toUnicode) continue;
      const cmap = new TextDecoder().decode(decodePDFRawStream(document.context.lookup(toUnicode)).decode());
      const chars = new Map();
      for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
        for (const match of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) {
          const units = match[2].match(/.{4}/g).map(unit => Number.parseInt(unit, 16));
          chars.set(match[1].toUpperCase(), String.fromCharCode(...units));
        }
      }
      maps.set(name.toString().slice(1), chars);
    }
    const contents = page.node.Contents();
    const references = contents instanceof PDFArray ? contents.asArray() : [contents];
    let activeFont;
    for (const reference of references) {
      const operators = new TextDecoder().decode(decodePDFRawStream(document.context.lookup(reference)).decode());
      for (const match of operators.matchAll(/\/([^\s]+)\s+[\d.]+\s+Tf|<([0-9a-f]+)>\s*Tj/gi)) {
        if (match[1]) { activeFont = maps.get(match[1]); continue; }
        if (activeFont) text.push((match[2].match(/.{4}/g) ?? []).map(code => activeFont.get(code.toUpperCase()) ?? "\uFFFD").join(""));
        else text.push(new TextDecoder("windows-1252").decode(Uint8Array.from(Buffer.from(match[2], "hex"))));
      }
    }
  }
  return { document, text: text.join(" ").replace(/\s+/g, " ").trim() };
}

async function startAdaptiveSession(worker, label = "Alex") {
  const response = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: label, practiceMinutes: 15 }),
  }), runtimeEnv, runtimeContext);
  assert.equal(response.status, 200);
  return response.json();
}

async function sendAdaptiveResponse(worker, session, text, remainingSeconds = 700) {
  const response = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "respond", sessionId: session.snapshot.sessionId, storageMode: session.storageMode, text, practiceMinutes: 15, remainingSeconds }),
  }), runtimeEnv, runtimeContext);
  assert.equal(response.status, 200);
  return response.json();
}

const adaptiveAnswers = [
  "I am a graduate student who works with international teams because I value cross-cultural learning. For example, I help classmates explain complex ideas. What do you think makes collaboration effective? I mean, supporting people from different backgrounds is a valuable opportunity.",
  "My studies are meaningful because they connect theory with practical projects. For example, compared with individual work, international teamwork challenges me to explain decisions more precisely. How would you approach that challenge? In other words, I learn by negotiating different perspectives.",
  "My hometown is a diverse desert city with strong communities. Compared with the smaller town where I lived before, it offers more opportunities; however, growth also creates transportation challenges. In other words, it taught me to balance independence with community responsibility. What do you think growing cities should protect?",
];

test("recovers a missing memory session, saves the final response once, and generates a PDF from the backup", async () => {
  const worker = await loadWorker("session-recovery-finalization");
  const session = await startAdaptiveSession(worker);
  const unfinishedReport = await worker.fetch(new Request(`http://localhost/api/practice/report?sessionId=${session.snapshot.sessionId}&mode=memory`), runtimeEnv, runtimeContext);
  assert.equal(unfinishedReport.status, 409);
  globalThis.__opiMemoryStore.sessions.delete(session.snapshot.sessionId);
  const responseId = crypto.randomUUID();
  const body = { action: "respond", sessionId: session.snapshot.sessionId, storageMode: "memory", snapshot: session.snapshot, responseId, text: "I enjoy photography because I like noticing small details in everyday life.", completeAfterResponse: true };
  const submit = () => worker.fetch(new Request("http://localhost/api/practice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), runtimeEnv, runtimeContext);
  const first = await submit();
  assert.equal(first.status, 200);
  const completed = await first.json();
  assert.equal(completed.snapshot.status, "completed");
  assert.equal(completed.snapshot.turns.length, 3);
  assert.equal(completed.snapshot.turns[1].id, responseId);
  assert.equal(completed.snapshot.turns[1].text, body.text);
  const retry = await submit();
  assert.equal(retry.status, 200);
  assert.deepEqual((await retry.json()).snapshot.turns, completed.snapshot.turns);
  globalThis.__opiMemoryStore.sessions.delete(session.snapshot.sessionId);
  const report = await worker.fetch(new Request("http://localhost/api/practice/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot: completed.snapshot }) }), runtimeEnv, runtimeContext);
  assert.equal(report.status, 200);
  assert.match(report.headers.get("content-type"), /application\/pdf/);
  const pdfBytes = new Uint8Array(await report.arrayBuffer());
  assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 4)), "%PDF");
  const { PDFDocument } = await import("pdf-lib");
  assert.equal((await PDFDocument.load(pdfBytes)).getPageCount(), 1);
  const invalid = structuredClone(completed.snapshot);
  invalid.turns[1].sequence = 99;
  const rejected = await worker.fetch(new Request("http://localhost/api/practice/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot: invalid }) }), runtimeEnv, runtimeContext);
  assert.equal(rejected.status, 400);
});

test("keeps the learner's topic after six responses without vocabulary corrections or invented places", async () => {
  const worker = await loadWorker("sustained-grounding");
  const session = await startAdaptiveSession(worker);
  for (let index = 0; index < 8; index++) {
    const text = `I enjoy taking photographs because noticing light helps me understand everyday life. Last week I tried a new technique and learned to be patient with the process. This is experience number ${index + 1}.`;
    const result = await sendAdaptiveResponse(worker, session, text, 700);
    const prompt = result.turns.find(turn => turn.role === "coach").text;
    assert.doesNotMatch(prompt, /hometown|that place|education policy|airport|You mentioned supporting others|You described|You connected/i);
    assert.match(prompt, /photograph|activity|patient|taking|what would you like|my question/i);
  }
});

test("advances saved conversations after successive brief answers while retries remain idempotent", async () => {
  const worker = await loadWorker("brief-answer-repetition-regression");
  let session = await startAdaptiveSession(worker);
  const answers = ["My name is Alex.", "I am an engineer.", "I live in Harare."];
  const questions = [];
  const normalizeQuestion = text => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  for (const [index, answer] of answers.entries()) {
    const responseId = crypto.randomUUID();
    const body = { action: "respond", sessionId: session.snapshot.sessionId, storageMode: session.storageMode, snapshot: session.snapshot, responseId, text: answer, practiceMinutes: 15, remainingSeconds: 800 - index * 15 };
    const post = () => worker.fetch(new Request("http://localhost/api/practice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), runtimeEnv, runtimeContext);
    const response = await post();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.turns[0].id, responseId);
    assert.equal(result.turns[0].text, answer);
    assert.equal(result.snapshot.turns.length, 1 + (index + 1) * 2);
    assert.deepEqual(result.snapshot.turns.filter(turn => turn.role === "learner").map(turn => turn.text), answers.slice(0, index + 1));
    const question = result.turns[1].text;
    assert.doesNotMatch(question, /tell me about yourself|learn about you|details about you/i);
    assert.ok(!questions.some(previous => normalizeQuestion(previous) === normalizeQuestion(question)), `A new recorded answer should get a new follow-up: ${question}`);
    if (index === 1) assert.match(question, /work|engineer|job|studies/i);
    if (index === 2) assert.match(question, /place|live|city|Harare|hometown/i);
    assert.ok(result.rubricProfile.responseHistory.every(item => item.signals.directness !== "answered"), "Conversational progress must not relabel brief answers as developed proficiency evidence");
    const retryResponse = await post();
    assert.equal(retryResponse.status, 200);
    const retried = await retryResponse.json();
    assert.deepEqual(retried.snapshot.turns, result.snapshot.turns, "Retrying the same response must not duplicate its question or answer");
    assert.equal(retried.turns[1].text, question);
    questions.push(question);
    session = result;
  }
  const saved = await worker.fetch(new Request(`http://localhost/api/practice?sessionId=${session.snapshot.sessionId}&mode=${session.storageMode}`), runtimeEnv, runtimeContext);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).snapshot.turns, session.snapshot.turns);
});

async function reachAdvancedStage(worker) {
  const session = await startAdaptiveSession(worker);
  const profiles = [];
  for (let index = 0; index < adaptiveAnswers.length; index += 1) {
    const result = await sendAdaptiveResponse(worker, session, adaptiveAnswers[index], 780 - index * 90);
    profiles.push(result.rubricProfile);
  }
  return { session, profiles };
}

test("creates and remembers a student account profile", async () => {
  const worker = await loadWorker("profile-flow");
  const createResponse = await worker.fetch(new Request("http://localhost/api/profile", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      asuEmail: "alex.morgan@asu.edu",
      password: "GlobalPractice26!",
      preferredFirstName: "Alex",
      surname: "Morgan",
      classCohort: "Spring 26",
      nativeLanguage: "Shona",
      targetLanguagePackId: "lang_en_us_v1",
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(createResponse.status, 200);
  const created = await createResponse.json();
  assert.equal(created.profile.preferredFirstName, "Alex");
  assert.equal(created.profile.surname, "Morgan");
  assert.equal(created.profile.classCohort, "Spring 26");
  assert.equal(created.profile.nativeLanguage, "Shona");
  assert.equal(created.profile.targetLanguagePackId, "lang_en_us_v1");
  assert.equal(created.profile.asuEmail, "alex.morgan@asu.edu");
  assert.equal("password" in created.profile, false);
  assert.equal("passwordHash" in created.profile, false);
  assert.equal("passwordSalt" in created.profile, false);

  const cookie = createResponse.headers.get("set-cookie");
  assert.ok(cookie);
  const readResponse = await worker.fetch(new Request("http://localhost/api/profile", { headers: { cookie } }), runtimeEnv, runtimeContext);
  const read = await readResponse.json();
  assert.equal(read.profile.preferredFirstName, "Alex");

  const signInResponse = await worker.fetch(new Request("http://localhost/api/profile", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "sign_in",
      asuEmail: "ALEX.MORGAN@ASU.EDU",
      password: "GlobalPractice26!",
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(signInResponse.status, 200);
  const signedIn = await signInResponse.json();
  assert.equal(signedIn.profile.id, created.profile.id);
  assert.ok(signInResponse.headers.get("set-cookie"));

  const rejectedSignIn = await worker.fetch(new Request("http://localhost/api/profile", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "sign_in",
      asuEmail: "alex.morgan@asu.edu",
      password: "WrongPassword!",
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(rejectedSignIn.status, 401);
});

for (const pathname of ["/", "/practice", "/shadow", "/community", "/transcript", "/progress", "/about", "/resources", "/resources/thunderbird-language-information", "/help"]) {
  test(`server-renders ${pathname}`, async () => {
    const response = await render(pathname);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
    const html = await response.text();
    assert.match(html, /Beyond Hello|AI-Guided Conversation Studio/i);
    assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
  });
}

test("landing page presents only the approved entry actions", async () => {
  const response = await render("/");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Go beyond hello\.[\s\S]*Speak with confidence\./i);
  assert.doesNotMatch(html, /Practice now\. Avoid surprises later\./i);
  assert.match(html, /An AI-Guided Conversation Studio\./i);
  assert.match(html, /Beyond Hello/i);
  assert.match(html, /\/icons\/beyond-hello-mark\.png/i);
  assert.match(html, /Begin My Practice/i);
  assert.doesNotMatch(html, /Conversation preview|landing-conversation-preview|landing-preview-signal/);
  assert.match(html, /<button[^>]*class="landing-secondary-action"[^>]*>[\s\S]*How it works[\s\S]*?<\/button>/i);
  assert.match(html, /href="\/practice"[^>]*>Begin My Practice/);
  assert.doesNotMatch(html, /Practice disclaimer/i);
  assert.doesNotMatch(html, /institution-mark/i);
  assert.match(html, /\/icons\/beyond-hello-16\.png/i);
  assert.match(html, /\/icons\/beyond-hello-180\.png/i);
  assert.doesNotMatch(html, /AI OPI|OPI Studio|Sign in to practice|ASU email|Start practice<\/a>/i);
});

test("practice setup is session-only and does not require an account", async () => {
  const response = await render("/practice");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Begin Your Practice/i);
  assert.match(html, /What is your first name\?/i);
  assert.match(html, /Which language would you like to practice\?/i);
  assert.match(html, /How long would you like to practice\?/i);
  assert.match(html, /How fast would you like to practice\?/i);
  for (const pace of ["slow", "medium", "fast"]) assert.match(html, new RegExp(`type="radio"[^>]*value="${pace}"|value="${pace}"[^>]*type="radio"`));
  assert.match(html, /10 seconds/);
  assert.match(html, /5 seconds/);
  assert.match(html, /No wait/);
  assert.match(html, /Continue/i);
  assert.doesNotMatch(html, /Question 1 of 3|ASU email|Password|Surname|Native language|Class \/ cohort|Create account|Sign in to practice/i);
  assert.match(html, /min="1"[^>]*max="20"/);
  const source = await readFile(new URL("../app/practice/page.tsx", import.meta.url), "utf8");
  assert.match(source, /onSubmit=\{submitSessionSetup\}/);
  assert.doesNotMatch(source, /setupStep|advanceSessionSetup|onPointerUp=.*completeSessionSetup/);
});

test("starts an anonymous practice session with the current first name", async () => {
  const worker = await loadWorker("anonymous-session-setup");
  const response = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: "Nia", practiceMinutes: 7 }),
  }), runtimeEnv, runtimeContext);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  const started = await response.json();
  assert.equal(started.snapshot.languagePackId, "lang_en_us_v1");
  assert.match(started.snapshot.turns[0].text, /Nia/i);
  assert.equal("participantKey" in started, false);
});

test("walks the student through the pre-conversation recording flow", async () => {
  const source = await readFile(new URL("../app/practice/page.tsx", import.meta.url), "utf8");
  assert.match(source, /here&apos;s how your conversation will work/i);
  assert.match(source, /After Maya finishes, a \$\{preparationDelay\}-second timer will begin/i);
  assert.match(source, /Fast pace has no preparation countdown/i);
  assert.match(source, /When you hear the beep, start speaking—recording begins automatically/i);
  assert.match(source, /When you finish speaking, select Send Response/i);
  assert.match(source, /Instruction \$\{readinessStep \+ 1\} of \$\{readinessCards\.length\}/i);
  assert.match(source, /readinessStep < readinessCards\.length - 1[\s\S]*Next/i);
  assert.match(source, /readinessStep > 0[\s\S]*Previous/i);
  assert.match(source, /busy \? "Preparing\.\.\." : "Start Conversation"/i);
  assert.match(source, /Try one question first/i);
  assert.match(source, /completeAfterResponse: ending \|\| timeExpired,/i);
  assert.match(source, /Begin full conversation/i);
  assert.match(source, /Try Another Question/i);
  assert.match(source, /speakMayaText\(questionPreviewInvitation, "en-US"\)/);
  assert.doesNotMatch(source, /Start interview|id="practice-duration"|Listen<\/span><span>Speak|conversation-progress|Stop recording|Retry sending/i);
});

test("does not recover trial snapshots into a saved transcript or generate trial reports", async () => {
  const worker = await loadWorker("temporary-question-trial");
  const trial = {
    kind: "trial", sessionId: "trial-not-saved", languagePackId: "lang_en_us_v1", localeTag: "en-US",
    objectiveId: "obj_en_warmup", title: "Try a question", status: "completed",
    turns: [{ id: "trial-question", role: "coach", text: "Tell me about yourself.", sequence: 1, occurredAt: new Date().toISOString() }],
  };
  const recovered = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "recover", sessionId: trial.sessionId, storageMode: "memory", snapshot: trial }),
  }), runtimeEnv, runtimeContext);
  assert.equal(recovered.status, 404);
  const report = await worker.fetch(new Request("http://localhost/api/practice/report", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot: trial }),
  }), runtimeEnv, runtimeContext);
  assert.equal(report.status, 400);
  for (const path of ["/api/practice", "/api/practice/report"]) {
    const result = await worker.fetch(new Request(`http://localhost${path}?sessionId=${trial.sessionId}&mode=memory`), runtimeEnv, runtimeContext);
    assert.equal(result.status, 404);
  }
});

test("keeps the Phase 4 live conversation focused, stateful, and recoverable", async () => {
  const source = await readFile(new URL("../app/practice/page.tsx", import.meta.url), "utf8");
  assert.match(source, /Listen to Maya&apos;s question, then answer naturally in your own words/i);
  assert.match(source, /Listen Again/i);
  assert.match(source, /Show Words/i);
  assert.match(source, /selectMayaVoice.*lib\/speech\/browser-voice/i);
  assert.match(source, /utterance\.voice = mayaVoice/i);
  assert.match(source, /utterance\.pitch = 1;/i);
  assert.match(source, /Send Response/i);
  assert.match(source, /End Conversation/i);
  assert.match(source, /audioBitsPerSecond:\s*48_000/i);
  assert.match(source, /submissionLock\.current/i);
  assert.match(source, /Save recording again/i);
  assert.match(source, /Connecting microphone/i);
  assert.match(source, /Try Microphone Again/i);
  assert.match(source, /Live transcript/i);
  assert.match(source, /transcriptText\.current\.trim\(\) \|\| response\.trim\(\)/i);
  assert.match(source, /Resume Conversation/i);
  assert.match(source, /Pause Conversation/i);
  assert.match(source, /mediaRecorder\.current\?\.state === "recording"[\s\S]*\.pause\(\)/i);
  assert.match(source, /mediaRecorder\.current\?\.state === "paused"[\s\S]*\.resume\(\)/i);
  assert.match(source, /completeAfterResponse: ending \|\| timeExpired,/i);
  assert.doesNotMatch(source, />Stop Recording</i);
});

test("shared navigation uses only the approved information architecture", async () => {
  const source = await readFile(new URL("../app/components/AppShell.tsx", import.meta.url), "utf8");
  assert.match(source, /href: "\/about"/i);
  assert.match(source, /href: "\/resources"/i);
  for (const pathname of ["/", "/practice", "/transcript", "/shadow", "/about", "/resources", "/help", "/community", "/progress", "/resources/thunderbird-language-information"]) {
    const response = await render(pathname);
    assert.equal(response.status, 200, pathname);
    assert.match(await response.text(), /<button[^>]*aria-label="Go to previous page"[^>]*>/i, pathname);
  }
  assert.doesNotMatch(source, /href: "\/help"|label: "Help"/i);
  assert.doesNotMatch(source, /label: "Practice"|label: "Replay"|label: "Fluent Example"|label: "My Progress"|Start practice/i);
});

test("keeps core navigation and conversation controls usable on phones", async () => {
  const styles = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(styles, /\.main-nav \{[^}]*grid-template-columns: repeat\(3, 1fr\)[^}]*position: fixed/i);
  assert.match(styles, /\.interviewer-bar \{[^}]*grid-template-columns: auto minmax\(0, 1fr\) auto/i);
  assert.match(styles, /\.response-composer \{[^}]*max-height: min\(52dvh, 470px\)[^}]*overflow-y: auto/i);
  assert.match(styles, /\.live-transcript p \{[^}]*max-height: 5\.5rem/i);
  assert.match(styles, /@media \(max-width: 380px\)/i);
});

test("uses protected CreateAI speech with cached browser-voice fallback", async () => {
  const [practiceSource, routeSource] = await Promise.all([
    readFile(new URL("../app/practice/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/speech/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(practiceSource, /fetch\("\/api\/speech"/i);
  assert.match(practiceSource, /mayaAudioCache/i);
  assert.match(practiceSource, /speakWithBrowserVoice/i);
  assert.match(routeSource, /CREATEAI_SERVICE_TOKEN|CreateAIConfig/i);
  assert.match(routeSource, /endpoint:\s*"speech"/i);
  assert.match(routeSource, /request_source:\s*"override_params"/i);
  assert.match(routeSource, /agentic:\s*false/i);
  assert.match(routeSource, /allowedVoices/i);
  assert.doesNotMatch(practiceSource, /CREATEAI_SERVICE_TOKEN/i);
});

test("proxies Maya audio through CreateAI without returning the service token", async () => {
  const worker = await loadWorker("createai-speech-proxy");
  const originalFetch = globalThis.fetch;
  let upstreamAuthorization = "";
  let upstreamPayload = null;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "https://api-main.aiml.asu.edu/query") {
      upstreamAuthorization = new Headers(init?.headers).get("authorization") ?? "";
      upstreamPayload = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ audio_response: "AQIDBA==" }), { headers: { "content-type": "application/json" } });
    }
    return originalFetch(input, init);
  };
  try {
    const response = await worker.fetch(new Request("http://localhost/api/speech", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ text: "你好，欢迎练习。", localeTag: "zh-CN" }),
    }), { ...runtimeEnv, CREATEAI_SERVICE_TOKEN: "test-service-token", CREATEAI_BASE_URL: "https://api-main.aiml.asu.edu" }, runtimeContext);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(response.headers.get("x-maya-voice"), "nova");
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3, 4]);
    assert.equal(upstreamAuthorization, "Bearer test-service-token");
    assert.equal(upstreamPayload.endpoint, "speech");
    assert.equal(upstreamPayload.query, "你好，欢迎练习。");
    assert.equal(upstreamPayload.agentic, false);
    assert.doesNotMatch(JSON.stringify(await response.headers), /test-service-token/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("keeps review focused on transcript access and direct PDF download", async () => {
  const source = await readFile(new URL("../app/transcript/page.tsx", import.meta.url), "utf8");
  assert.match(source, /Your Conversation, Revisited/);
  assert.match(source, /aria-expanded=\{transcriptOpen\}/);
  assert.match(source, /aria-controls="conversation-replay"/);
  assert.match(source, /hidden=\{!transcriptOpen\}/);
  assert.doesNotMatch(source, /practice-reflection-report|Observed strengths|Next practice task|Share anonymously/);
  assert.match(source, /Make your next practice better/);
  assert.match(source, /fetch\(reportHref\)/i);
  assert.match(source, /URL\.createObjectURL/i);
  assert.match(source, /link\.download = filename/i);
});

test("builds student-specific progress from completed conversations", async () => {
  const worker = await loadWorker("progress-history");
  const participantKey = "progress-student";
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: "Alex", participantKey, practiceMinutes: 5 }),
  }), runtimeEnv, runtimeContext);
  assert.equal(startResponse.status, 200);
  const started = await startResponse.json();
  const answer = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "respond", sessionId: started.snapshot.sessionId, storageMode: started.storageMode, text: adaptiveAnswers[0], practiceMinutes: 5, remainingSeconds: 200 }),
  }), runtimeEnv, runtimeContext);
  assert.equal(answer.status, 200);
  const completion = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "complete", sessionId: started.snapshot.sessionId, storageMode: started.storageMode }),
  }), runtimeEnv, runtimeContext);
  assert.equal(completion.status, 200);

  const unauthorized = await worker.fetch(new Request("http://localhost/api/progress"), runtimeEnv, runtimeContext);
  assert.equal(unauthorized.status, 401);
  const progressResponse = await worker.fetch(new Request("http://localhost/api/progress", {
    headers: { cookie: `opi_profile=memory:${participantKey}` },
  }), runtimeEnv, runtimeContext);
  assert.equal(progressResponse.status, 200);
  const progress = await progressResponse.json();
  assert.equal(progress.sessions.length, 1);
  assert.equal(progress.sessions[0].sessionId, started.snapshot.sessionId);
  assert.equal(progress.sessions[0].languageName, "English");
  assert.equal(Object.keys(progress.sessions[0].dimensions).length, 5);
  assert.match(progress.disclaimer, /not ACTFL levels|not.*official ratings/i);
});

test("answers learner questions and recognizes strategic repair language", async () => {
  const worker = await loadWorker("connected-question-and-repair");
  const started = await startAdaptiveSession(worker);
  const questionResponse = await sendAdaptiveResponse(worker, started, adaptiveAnswers[0]);
  assert.match(questionResponse.turns[1].text, /To answer your question/i);
  assert.match(questionResponse.turns[1].text, /collaboration|work or studies/i);
  assert.ok(questionResponse.rubricProfile.responseHistory[0].signals.questionCount >= 1);

  const repaired = await sendAdaptiveResponse(worker, started, "I mean, my studies matter because they help me support international classmates. Another way to say it is that I learn by explaining ideas when our perspectives differ.", 620);
  const latestRubric = repaired.rubricProfile.responseHistory.at(-1);
  assert.ok(latestRubric.signals.repairStrategyCount >= 1);
  assert.match(repaired.turns[1].text, /people|perspectives|event|situation|work|studies/i);
});

test("runs an adaptive practice conversation and saves every turn", async () => {
  const worker = await loadWorker("practice-flow");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: "Alex", practiceMinutes: 15 }),
  }), runtimeEnv, runtimeContext);
  assert.equal(startResponse.status, 200);
  const started = await startResponse.json();
  assert.match(started.snapshot.turns[0].text, /tell me about yourself/i);
  assert.match(started.snapshot.turns[0].text, /Hi Alex, my name is Maya/i);
  assert.equal(started.snapshot.turns[0].role, "coach");

  const response = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "I work with an international education team, and I enjoy helping people communicate clearly.",
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(response.status, 200);
  const continued = await response.json();
  assert.deepEqual(continued.turns.map((turn) => turn.role), ["learner", "coach"]);
  assert.match(continued.turns[1].text, /work or studies|meaningful/i);

  const savedResponse = await worker.fetch(new Request(`http://localhost/api/practice?sessionId=${started.snapshot.sessionId}&mode=${started.storageMode}`), runtimeEnv, runtimeContext);
  assert.equal(savedResponse.status, 200);
  const saved = await savedResponse.json();
  assert.equal(saved.snapshot.turns.length, 3);
  assert.deepEqual(saved.snapshot.turns.map((turn) => turn.sequence), [1, 2, 3]);

  const learnerTurn = continued.turns.find((turn) => turn.role === "learner");
  const recordingForm = new FormData();
  recordingForm.set("audio", new File([new Uint8Array([1, 2, 3, 4])], "answer.webm", { type: "audio/webm" }));
  recordingForm.set("sessionId", started.snapshot.sessionId);
  recordingForm.set("messageId", learnerTurn.id);
  recordingForm.set("durationMs", "1200");
  recordingForm.set("consentGranted", "true");
  recordingForm.set("mode", started.storageMode);
  const recordingResponse = await worker.fetch(new Request("http://localhost/api/practice/recording", { method: "POST", body: recordingForm }), runtimeEnv, runtimeContext);
  assert.equal(recordingResponse.status, 200);
  const recording = await recordingResponse.json();
  assert.match(recording.recording.playbackUrl, /api\/practice\/recording/);

  const recordingListResponse = await worker.fetch(new Request(`http://localhost/api/practice/recording?sessionId=${started.snapshot.sessionId}&mode=${started.storageMode}`), runtimeEnv, runtimeContext);
  const recordingList = await recordingListResponse.json();
  assert.equal(recordingList.recordings.length, 1);
  assert.equal(recordingList.recordings[0].messageId, learnerTurn.id);

  const audioResponse = await worker.fetch(new Request(`http://localhost${recording.recording.playbackUrl}`), runtimeEnv, runtimeContext);
  assert.equal(audioResponse.status, 200);
  assert.equal(audioResponse.headers.get("content-type"), "audio/webm");
});

test("accepts a controlled long recording and exposes upload diagnostics", async () => {
  const worker = await loadWorker("long-recording-diagnostics");
  const started = await startAdaptiveSession(worker, "Nia");
  const continued = await sendAdaptiveResponse(worker, started, "I enjoy working with international teams because every project gives me a different perspective.");
  const learnerTurn = continued.turns.find((turn) => turn.role === "learner");

  const longForm = new FormData();
  longForm.set("audio", new File([new Uint8Array(512 * 1024)], "long-answer.webm", { type: "audio/webm" }));
  longForm.set("sessionId", started.snapshot.sessionId);
  longForm.set("messageId", learnerTurn.id);
  longForm.set("durationMs", String(10 * 60 * 1000));
  longForm.set("consentGranted", "true");
  longForm.set("mode", started.storageMode);
  longForm.set("clientUploadId", "long-recording-test");
  const accepted = await worker.fetch(new Request("http://localhost/api/practice/recording", { method: "POST", body: longForm }), runtimeEnv, runtimeContext);
  assert.equal(accepted.status, 200);
  assert.ok(accepted.headers.get("x-recording-diagnostic-id"));

  const routeSource = await readFile(new URL("../app/api/practice/recording/route.ts", import.meta.url), "utf8");
  assert.match(routeSource, /15 \* 1024 \* 1024/i);
  assert.match(routeSource, /status:\s*413|,\s*413\)/i);
  assert.match(routeSource, /failureLocation/i);
  assert.match(routeSource, /x-recording-diagnostic-id/i);
});

test("runs localized practice turns for Spanish and Japanese packs", async () => {
  const worker = await loadWorker("localized-practice-flow");
  const cases = [
    {
      languagePackId: "lang_es_es_v1",
      name: "Ana",
      answer: "Soy estudiante y me gusta aprender idiomas con mis amigos.",
      opening: /Hola Ana|cuéntame sobre ti/i,
      followUp: /idiomas|aprender/i,
    },
    {
      languagePackId: "lang_ja_jp_v1",
      name: "Yuki",
      answer: "私は大学で国際経営を勉強しています。",
      opening: /Yukiさん|教えてください/,
      followUp: /(?:勉強|学び|国際経営|そのこと).*?(?:興味|どのよう)/,
    },
  ];

  for (const item of cases) {
    const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start", languagePackId: item.languagePackId, participantName: item.name }),
    }), runtimeEnv, runtimeContext);
    assert.equal(startResponse.status, 200);
    const started = await startResponse.json();
    assert.match(started.snapshot.turns[0].text, item.opening);

    const response = await worker.fetch(new Request("http://localhost/api/practice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "respond",
        sessionId: started.snapshot.sessionId,
        storageMode: started.storageMode,
        text: item.answer,
      }),
    }), runtimeEnv, runtimeContext);
    assert.equal(response.status, 200);
    const continued = await response.json();
    assert.match(continued.turns[1].text, item.followUp);
    assert.notEqual(continued.turns[1].text, started.snapshot.turns[0].text);
    assert.equal(continued.snapshot.turns.filter(turn => turn.role === "learner").length, 1);
  }
});

test("advances through unused localized questions after answered turns", async () => {
  const worker = await loadWorker("localized-question-memory");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_es_es_v1", participantName: "Ana" }),
  }), runtimeEnv, runtimeContext);
  const started = await startResponse.json();
  const answers = [
    "Soy estudiante de negocios internacionales y disfruto aprender idiomas con otras personas.",
    "En mi tiempo libre leo novelas, camino por el parque y cocino con mi familia.",
    "Mi ciudad natal es grande, diversa y tiene mercados muy interesantes cerca del centro.",
  ];
  const questions = [];

  for (const text of answers) {
    const response = await worker.fetch(new Request("http://localhost/api/practice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "respond",
        sessionId: started.snapshot.sessionId,
        storageMode: started.storageMode,
        text,
        practiceMinutes: 10,
        remainingSeconds: 500,
      }),
    }), runtimeEnv, runtimeContext);
    assert.equal(response.status, 200);
    const continued = await response.json();
    questions.push(continued.turns[1].text);
  }

  assert.equal(new Set(questions).size, questions.length);
});

test("includes accented Spanish evidence in a one-page report without requesting a remote font", async () => {
  const worker = await loadWorker("spanish-report-font-regression");
  const post = body => worker.fetch(new Request("http://localhost/api/practice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), runtimeEnv, runtimeContext);
  const start = await (await post({ action: "start", languagePackId: "lang_es_es_v1", participantName: "Ana" })).json();
  const completed = await (await post({ action: "respond", sessionId: start.snapshot.sessionId, storageMode: start.storageMode, text: "Estudio administración porque me interesa trabajar con otras personas. Por ejemplo, ayudo a mis compañeros a organizar proyectos.", completeAfterResponse: true })).json();
  assert.ok(completed.rubricProfile.responseHistory[0].signals.connectorCount >= 2);
  assert.ok(completed.rubricProfile.responseHistory[0].signals.elaborationCount >= 2);
  const originalFetch = globalThis.fetch;
  let fontRequests = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input.url ?? input).includes("/fonts/")) { fontRequests++; throw new Error("Transcript font must not be requested"); }
    return originalFetch(input, init);
  };
  try {
    const response = await worker.fetch(new Request("http://localhost/api/practice/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot: completed.snapshot }) }), runtimeEnv, runtimeContext);
    assert.equal(response.status, 200);
    const { document, text } = await practicePdfText(await response.arrayBuffer());
    assert.equal(document.getPageCount(), 1);
    assert.match(text, /administración/);
    assert.match(text, /porque me interesa trabajar con otras personas/);
    assert.match(text, /compañeros/);
    assert.doesNotMatch(text, /\uFFFD|overall score|proficiency rating|\d\s*\/\s*5/i);
    assert.equal(fontRequests, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("renders Japanese and Chinese learner excerpts with their actual Unicode glyphs", async () => {
  const worker = await loadWorker("unicode-practice-report-evidence");
  const originalFetch = globalThis.fetch;
  let fontRequests = 0;
  const fontBytes = await readFile(new URL("../public/fonts/noto-cjk-report.ttf", import.meta.url));
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input.url ?? input));
    if (url.pathname === "/fonts/noto-cjk-report.ttf") {
      assert.equal(url.origin, "http://localhost", "Learner excerpts should not trigger a font request to an unrelated host");
      fontRequests++;
      return new Response(fontBytes, { headers: { "content-type": "font/ttf" } });
    }
    return originalFetch(input, init);
  };
  try {
    for (const [languagePackId, localeTag, objectiveId, answer] of [
      ["lang_ja_jp_v1", "ja-JP", "obj_ja_warmup", "私は料理が好きです。週末は妹とスープを作ります。"],
      ["lang_zh_cn_v1", "zh-CN", "obj_zh_warmup", "我喜欢做饭，因为做饭让我放松。我有两个姐姐。"],
    ]) {
      const snapshot = {
        sessionId: crypto.randomUUID(), languagePackId, localeTag, objectiveId, title: "Practice conversation", status: "completed",
        turns: [
          { id: crypto.randomUUID(), role: "coach", text: "Tell me about an activity you enjoy.", sequence: 1, occurredAt: "2026-12-11T12:00:00.000Z" },
          { id: crypto.randomUUID(), role: "learner", text: answer, sequence: 2, occurredAt: "2026-12-11T12:00:12.000Z" },
        ],
      };
      const response = await worker.fetch(new Request("http://localhost/api/practice/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot }) }), runtimeEnv, runtimeContext);
      assert.equal(response.status, 200);
      const { document, text } = await practicePdfText(await response.arrayBuffer());
      assert.equal(document.getPageCount(), 1);
      assert.ok(text.replace(/\s/g, "").includes(answer), `Report must retain the actual ${localeTag} answer`);
      assert.doesNotMatch(text, /\uFFFD/);
      const { PDFDict, PDFName, decodePDFRawStream } = await import("pdf-lib");
      const descriptors = document.context.enumerateIndirectObjects().map(([, object]) => object)
        .filter(object => object instanceof PDFDict && object.get(PDFName.of("Type"))?.toString() === "/FontDescriptor");
      let embeddedFonts = 0;
      for (const descriptor of descriptors) {
        assert.ok(!descriptor.has(PDFName.of("FontFile3")), "Do not regress to fontkit's malformed CFF subsets");
        const reference = descriptor.get(PDFName.of("FontFile2"));
        if (!reference) continue;
        embeddedFonts++;
        const bytes = decodePDFRawStream(document.context.lookup(reference)).decode();
        const signature = [...bytes.slice(0, 4)].join(",");
        assert.ok(signature === "0,1,0,0" || signature === "116,114,117,101", "The embedded glyph program must have a valid TrueType sfnt signature, not WOFF2 or raw CFF");
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const tags = Array.from({ length: view.getUint16(4) }, (_, index) => new TextDecoder().decode(bytes.slice(12 + index * 16, 16 + index * 16)));
        assert.ok(tags.includes("glyf") && tags.includes("maxp"), "The embedded TrueType font must include glyph outlines and glyph count tables");
      }
      assert.ok(embeddedFonts >= 2, "Both the report font and CJK glyphs must be embedded for portable viewing");
    }
    assert.ok(fontRequests >= 1, "The CJK font should be loaded when a Latin font cannot render the evidence");
  } finally { globalThis.fetch = originalFetch; }
});

test("keeps a long answer's evidence, refined version, and next task on one readable page", async () => {
  const worker = await loadWorker("long-evidence-practice-report");
  const answer = "Um, I enjoy cooking because it gives me time to focus on a practical activity after work. For example, last Sunday my sister and I prepared a vegetable soup and compared two different recipes. First we checked what was already in the kitchen, then we chose the ingredients together and divided the preparation between us. "
    + "I learned that agreeing on a plan before starting made it easier to work together, and I would like to try another recipe with her soon. ".repeat(12);
  const snapshot = {
    sessionId: crypto.randomUUID(), languagePackId: "lang_en_us_v1", localeTag: "en-US", objectiveId: "obj_en_warmup", title: "Practice conversation", status: "completed",
    turns: [
      { id: crypto.randomUUID(), role: "coach", text: "Tell me about an activity you enjoy.", sequence: 1, occurredAt: "2026-12-11T12:00:00.000Z" },
      { id: crypto.randomUUID(), role: "learner", text: answer, sequence: 2, occurredAt: "2026-12-11T12:00:12.000Z" },
    ],
  };
  const response = await worker.fetch(new Request("http://localhost/api/practice/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot }) }), runtimeEnv, runtimeContext);
  assert.equal(response.status, 200);
  const { document, text } = await practicePdfText(await response.arrayBuffer());
  assert.equal(document.getPageCount(), 1);
  assert.match(text, /vegetable soup/);
  assert.match(text, /Your next practice/);
  assert.match(text, /excerpt/i, "Shortened source material must be identified as an excerpt");
  assert.doesNotMatch(text, /overall score|proficiency rating|\uFFFD/i);
});

test("continues a Spanish conversation after brief replies and retains the cooking context", async () => {
  const worker = await loadWorker("natural-spanish-dialogue");
  const start = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_es_es_v1", participantName: "Ana", practiceMinutes: 15 }),
  }), runtimeEnv, runtimeContext);
  const session = await start.json();
  const questions = [];
  for (const [text, topic] of [["Soy estudiante.", /estudios|clases/], ["Me gusta cocinar.", /cocinar|plato|cocinas/], ["Porque me relaja.", /cocinar|plato|cocinas|cocina/]]) {
    const response = await worker.fetch(new Request("http://localhost/api/practice", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "respond", sessionId: session.snapshot.sessionId, storageMode: session.storageMode, text, practiceMinutes: 15, remainingSeconds: 800 }),
    }), runtimeEnv, runtimeContext);
    assert.equal(response.status, 200);
    const data = await response.json();
    const question = data.turns[1].text;
    assert.match(question, topic);
    assert.doesNotMatch(question, /[«»“”]|necesito.*detalle|responde solo|Qué disfrutas de/i);
    questions.push(question);
  }
  assert.equal(new Set(questions).size, questions.length);
});

test("redirects mixed-language French responses and records the language-use flag", async () => {
  const worker = await loadWorker("french-language-consistency");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_fr_fr_v1", participantName: "Camille" }),
  }), runtimeEnv, runtimeContext);
  const started = await startResponse.json();

  const mixedResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "Je suis étudiante et I really enjoy learning languages.",
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(mixedResponse.status, 200);
  const redirected = await mixedResponse.json();
  assert.match(redirected.turns[1].text, /anglais|français/i);
  assert.equal(redirected.rubricProfile.languageUse.status, "mixed_language");
  assert.ok(redirected.rubricProfile.languageUse.englishWords.includes("really"));

  const cleanResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "Je suis étudiante et j’aime apprendre les langues avec mes amis.",
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(cleanResponse.status, 200);
  const continued = await cleanResponse.json();
  assert.doesNotMatch(continued.turns[1].text, /j’ai entendu.*anglais/i);
});

test("keeps the current question unchanged until a recorded response has a transcript", async () => {
  const worker = await loadWorker("recording-without-transcript");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: "Alex" }),
  }), runtimeEnv, runtimeContext);
  const started = await startResponse.json();

  const response = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "",
      hasRecording: true,
    }),
  }), runtimeEnv, runtimeContext);

  assert.equal(response.status, 422);
  assert.equal((await response.json()).code, "TRANSCRIPT_REQUIRED");
  const unchanged = await worker.fetch(new Request(`http://localhost/api/practice?sessionId=${started.snapshot.sessionId}&mode=${started.storageMode}`), runtimeEnv, runtimeContext);
  assert.deepEqual((await unchanged.json()).snapshot.turns, started.snapshot.turns);

  const placeholder = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "respond", sessionId: started.snapshot.sessionId, storageMode: started.storageMode, text: "[Spoken response recorded. Automatic transcript unavailable.]", hasRecording: true }),
  }), runtimeEnv, runtimeContext);
  assert.equal(placeholder.status, 422);

  const retryResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "I usually wake up early, attend classes during the day, and study with friends in the evening because the routine helps me stay focused.",
    }),
  }), runtimeEnv, runtimeContext);
  const retried = await retryResponse.json();
  assert.equal(retryResponse.status, 200);
  assert.equal(retried.snapshot.turns.filter(turn => turn.role === "learner").length, 1);
  assert.doesNotMatch(retried.turns[1].text, /didn.t catch an answer|describe your typical day/i);
});

test("ending saves an untranscribed response without asking the question again", async () => {
  const worker = await loadWorker("end-untranscribed-recording");
  const started = await startAdaptiveSession(worker);
  const response = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "respond", sessionId: started.snapshot.sessionId, storageMode: started.storageMode, text: "", hasRecording: true, completeAfterResponse: true }),
  }), runtimeEnv, runtimeContext);
  assert.equal(response.status, 200);
  const completed = await response.json();
  assert.equal(completed.snapshot.status, "completed");
  assert.match(completed.turns[0].text, /spoken response recorded/i);
  assert.doesNotMatch(completed.turns[1].text, /couldn't hear|try again|tell me about yourself/i);
});

test("keeps brief or redirected answers conversational while preserving their assessment evidence", async () => {
  const worker = await loadWorker("response-relevance");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: "Alex" }),
  }), runtimeEnv, runtimeContext);
  const started = await startResponse.json();

  const offTopicResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "Dogs are very loyal animals and they make wonderful companions for many families.",
    }),
  }), runtimeEnv, runtimeContext);
  const offTopic = await offTopicResponse.json();
  assert.match(offTopic.turns[1].text, /pets|dogs|animals/i);
  assert.doesNotMatch(offTopic.turns[1].text, /question was about you|tell me about yourself/i);
  assert.equal(offTopic.rubricProfile.responseHistory.at(-1).signals.directness, "did_not_answer");
  assert.doesNotMatch(offTopic.turns[1].text, /great|wonderful|excellent|hometown|memorable trip/i);

  const partialResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "I am a student.",
    }),
  }), runtimeEnv, runtimeContext);
  const partial = await partialResponse.json();
  assert.match(partial.turns[1].text, /work|studies|study|student|class/i);
  assert.doesNotMatch(partial.turns[1].text, /more detail|tell me about yourself/i);
  assert.notEqual(partial.rubricProfile.responseHistory.at(-1).signals.directness, "answered");
  assert.doesNotMatch(partial.turns[1].text, /hometown|memorable trip/i);

  const answeredResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "I am a graduate student, I work in education, and I enjoy learning about people from different cultures.",
    }),
  }), runtimeEnv, runtimeContext);
  const answered = await answeredResponse.json();
  assert.match(answered.turns[1].text, /work or studies|meaningful/i);
  assert.doesNotMatch(answered.turns[1].text, /great|wonderful|excellent/i);
  assert.equal(answered.rubricProfile.responseHistory.at(-1).signals.directness, "answered");
  assert.equal(new Set([offTopic, partial, answered].map(result => result.turns[1].text)).size, 3);
});

test("grounds place follow-ups in geographic evidence from the learner", async () => {
  const worker = await loadWorker("grounded-place-follow-up");
  const start = async (name) => {
    const response = await worker.fetch(new Request("http://localhost/api/practice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: name }),
    }), runtimeEnv, runtimeContext);
    return response.json();
  };
  const respond = async (session, text) => {
    const response = await worker.fetch(new Request("http://localhost/api/practice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "respond", sessionId: session.snapshot.sessionId, storageMode: session.storageMode, text }),
    }), runtimeEnv, runtimeContext);
    return response.json();
  };

  const educationSession = await start("Jordan");
  const educationReply = await respond(
    educationSession,
    "I graduated from ASU last year, and I enjoy taking photographs and meeting new people on weekends.",
  );
  assert.match(educationReply.turns[1].text, /activity|enjoyed|valuable/i);
  assert.doesNotMatch(educationReply.turns[1].text, /that place|place you come from|place has influenced|hometown/i);

  const placeSession = await start("Tariro");
  const placeReply = await respond(
    placeSession,
    "I am from Zimbabwe, and I grew up in Harare. The city and its community shaped many of my values.",
  );
  assert.match(placeReply.turns[1].text, /place|influenced|preserve/i);
});

test("moves through connected OPI-style stages using the learner's latest topic", async () => {
  const worker = await loadWorker("opi-stage-flow");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: "Alex" }),
  }), runtimeEnv, runtimeContext);
  const started = await startResponse.json();
  const answers = [
    "I am a student and I enjoy learning about people from different cultures because it helps me understand new ideas.",
    "I enjoy my studies because I can work with classmates from many countries and learn from their experiences.",
    "My hometown is a busy place near the mountains, with friendly neighborhoods, markets, and many outdoor activities.",
    "Last year I traveled with friends. First we planned the route, then we visited three cities, and finally we returned home because it was our first long trip together.",
    "Technology has changed education because students can learn anywhere. However, online learning also requires discipline and good access.",
    "If I had unlimited money, I would improve public libraries in my community because they give people access to education and technology.",
  ];

  const followUps = [];
  for (const text of answers) {
    const response = await worker.fetch(new Request("http://localhost/api/practice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "respond",
        sessionId: started.snapshot.sessionId,
        storageMode: started.storageMode,
        text,
        practiceMinutes: 15,
        remainingSeconds: 800,
      }),
    }), runtimeEnv, runtimeContext);
    assert.equal(response.status, 200);
    const continued = await response.json();
    followUps.push(continued.turns[1].text);
  }

  assert.match(followUps[1], /work|studies|classmates/i);
  assert.match(followUps[2], /place|hometown|event/i);
  assert.match(followUps[3], /travel|trip|flight|luggage|trade-off|broader lesson/i);
  assert.match(followUps[4], /technology|(?:AI|learning) tool|school|workplace/i);
  assert.match(followUps[5], /libraries|community|technology|education/i);
  assert.ok(followUps.slice(1, 5).every((prompt) => !/^You (connected|described|mentioned|brought|raised)/i.test(prompt)));
  assert.equal(new Set(followUps).size, followUps.length);
  assert.doesNotMatch(followUps.join(" "), /score|pass|fail|proficiency level|fluent enough/i);

  const completeResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "complete",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(completeResponse.status, 200);
  const completed = await completeResponse.json();
  assert.match(completed.turns[0].text, /saved|review/i);

  const reportResponse = await worker.fetch(
    new Request(`http://localhost/api/practice/report?sessionId=${started.snapshot.sessionId}&mode=${started.storageMode}`),
    runtimeEnv,
    runtimeContext,
  );
  assert.equal(reportResponse.status, 200);
  assert.match(reportResponse.headers.get("content-type"), /application\/pdf/i);
  assert.match(reportResponse.headers.get("content-disposition"), /attachment/i);
  assert.match(reportResponse.headers.get("content-disposition"), /beyond-hello-practice-report/i);
  const reportBytes = new Uint8Array(await reportResponse.arrayBuffer());
  assert.equal(new TextDecoder().decode(reportBytes.slice(0, 4)), "%PDF");

  const estimateResponse = await worker.fetch(
    new Request(`http://localhost/api/practice?sessionId=${started.snapshot.sessionId}&mode=${started.storageMode}`),
    runtimeEnv,
    runtimeContext,
  );
  assert.equal(estimateResponse.status, 200);
  const estimated = await estimateResponse.json();
  assert.equal(estimated.practiceEstimate.level, "Intermediate");
  assert.equal(estimated.practiceEstimate.label, "Intermediate-like evidence");
  assert.equal(estimated.practiceEstimate.evidenceStatus, "ready");
  assert.match(estimated.practiceEstimate.disclaimer, /unofficial AI practice estimate/i);
  assert.match(estimated.practiceEstimate.disclaimer, /not an ACTFL OPI rating/i);
  assert.match(estimated.practiceEstimate.basis, /FACT framework/i);
  assert.match(estimated.practiceEstimate.basis, /pronunciation, stress, intonation, fluency/i);
  assert.deepEqual(
    estimated.practiceEstimate.observations.map((observation) => observation.label),
    ["Functions and tasks", "Accuracy", "Context and content", "Text type"],
  );
  assert.equal(estimated.practiceEstimate.observations[1].status, "not_assessed");
  assert.match(estimated.practiceEstimate.sourceUrl, /actfl\.org/);
});

test("uses the selected duration to reach a natural wind-down", async () => {
  const worker = await loadWorker("timed-wind-down");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: "Alex", practiceMinutes: 2 }),
  }), runtimeEnv, runtimeContext);
  const started = await startResponse.json();

  const firstResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "I am a student from Phoenix and I enjoy studying global business because I meet people from many cultures.",
      practiceMinutes: 2,
      remainingSeconds: 95,
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(firstResponse.status, 200);

  const secondResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "I enjoy my studies because I learn from classmates from many cultures and apply new ideas to real projects.",
      practiceMinutes: 2,
      remainingSeconds: 55,
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(secondResponse.status, 200);
  const stillConversing = await secondResponse.json();
  assert.doesNotMatch(stillConversing.turns[1].text, /score|pass|fail|proficiency/i);

  const finalAnswerResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "respond",
      sessionId: started.snapshot.sessionId,
      storageMode: started.storageMode,
      text: "My final answer is that international teamwork helps me compare perspectives and explain decisions more clearly.",
      practiceMinutes: 2,
      remainingSeconds: 0,
      completeAfterResponse: true,
    }),
  }), runtimeEnv, runtimeContext);
  assert.equal(finalAnswerResponse.status, 200);
  const completed = await finalAnswerResponse.json();
  assert.equal(completed.completed, true);
  assert.equal(completed.turns[0].role, "learner");
  assert.equal(completed.turns[1].role, "coach");
  assert.match(completed.turns[1].text, /thank you|saved|review/i);
});

test("progresses the adaptive coaching stage one step at a time", async () => {
  const worker = await loadWorker("adaptive-stage-progression");
  const { profiles } = await reachAdvancedStage(worker);
  assert.deepEqual(profiles.map((profile) => profile.currentStage), ["Expanding", "Confident", "Advanced"]);
  assert.deepEqual(profiles.at(-1).stageHistory, ["Expanding", "Confident", "Advanced"]);
});

test("regresses only one coaching stage when performance drops", async () => {
  const worker = await loadWorker("adaptive-stage-regression");
  const { session, profiles } = await reachAdvancedStage(worker);
  assert.equal(profiles.at(-1).currentStage, "Advanced");
  const result = await sendAdaptiveResponse(worker, session, "It was good.", 480);
  assert.equal(result.rubricProfile.currentStage, "Confident");
  assert.equal(result.rubricProfile.stageHistory.at(-1), "Confident");
  assert.match(result.turns[1].text, /memorable|event|experience|question/i);
});

test("returns weighted 1-to-5 rubric scoring output", async () => {
  const worker = await loadWorker("adaptive-scoring-output");
  const session = await startAdaptiveSession(worker);
  const result = await sendAdaptiveResponse(worker, session, adaptiveAnswers[0]);
  const expected = {
    communicationEffectiveness: 0.30,
    vocabularyGrowth: 0.20,
    curiosityInquiry: 0.15,
    confidenceFluency: 0.15,
    strategicCommunication: 0.20,
  };
  assert.deepEqual(Object.keys(result.rubricProfile.dimensions).sort(), Object.keys(expected).sort());
  for (const [key, weight] of Object.entries(expected)) {
    const dimension = result.rubricProfile.dimensions[key];
    assert.equal(dimension.weight, weight);
    assert.ok(dimension.score >= 1 && dimension.score <= 5);
    assert.ok(dimension.evidence.length > 20);
  }
  assert.ok(result.rubricProfile.overallScore >= 1 && result.rubricProfile.overallScore <= 5);
});

test("generates an actionable end-of-conversation coaching summary", async () => {
  const worker = await loadWorker("adaptive-summary");
  const { session } = await reachAdvancedStage(worker);
  const completeResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "complete", sessionId: session.snapshot.sessionId, storageMode: session.storageMode, practiceMinutes: 15, remainingSeconds: 0 }),
  }), runtimeEnv, runtimeContext);
  assert.equal(completeResponse.status, 200);
  const completed = await completeResponse.json();
  assert.ok(completed.rubricProfile.strengths.length >= 1);
  assert.ok(completed.rubricProfile.growthAreas.length >= 1);
  assert.ok(completed.rubricProfile.recommendation.length > 20);
  assert.ok(completed.rubricProfile.strongerPhrase.length > 10);
  assert.match(completed.rubricProfile.disclaimer, /not ACTFL levels|not.*official proficiency/i);
});

test("recomputes the same rubric profile consistently from saved turns", async () => {
  const worker = await loadWorker("adaptive-consistency");
  const { session, profiles } = await reachAdvancedStage(worker);
  const readResponse = await worker.fetch(new Request(`http://localhost/api/practice?sessionId=${session.snapshot.sessionId}&mode=${session.storageMode}`), runtimeEnv, runtimeContext);
  assert.equal(readResponse.status, 200);
  const saved = await readResponse.json();
  assert.equal(saved.rubricProfile.currentStage, profiles.at(-1).currentStage);
  assert.equal(saved.rubricProfile.overallScore, profiles.at(-1).overallScore);
  assert.deepEqual(saved.rubricProfile.stageHistory, profiles.at(-1).stageHistory);
  assert.deepEqual(saved.rubricProfile.dimensions, profiles.at(-1).dimensions);
});

test("does not estimate a level from an incomplete or insufficient sample", async () => {
  const worker = await loadWorker("limited-practice-estimate");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1", participantName: "Alex" }),
  }), runtimeEnv, runtimeContext);
  const started = await startResponse.json();
  const estimateResponse = await worker.fetch(
    new Request(`http://localhost/api/practice?sessionId=${started.snapshot.sessionId}&mode=${started.storageMode}`),
    runtimeEnv,
    runtimeContext,
  );
  const estimated = await estimateResponse.json();
  assert.equal(estimated.practiceEstimate.level, null);
  assert.equal(estimated.practiceEstimate.evidenceStatus, "limited");
  assert.match(estimated.practiceEstimate.summary, /finish the conversation/i);
});

test("saves a consented second shadow attempt without creating a score", async () => {
  const worker = await loadWorker("shadow-flow");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start_shadow", languagePackId: "lang_en_us_v1", objectiveId: "obj_en_warmup" }),
  }), runtimeEnv, runtimeContext);
  assert.equal(startResponse.status, 200);
  const started = await startResponse.json();
  assert.equal(started.snapshot.turns.length, 0);

  const form = new FormData();
  form.set("audio", new File([new Uint8Array([7, 8, 9])], "shadow.webm", { type: "audio/webm" }));
  form.set("sessionId", started.snapshot.sessionId);
  form.set("fluentExampleId", "fluent_en_intro_01");
  form.set("sentenceIndex", "0");
  form.set("sentenceText", "I work in international education, where I help teams communicate across cultures.");
  form.set("durationMs", "1800");
  form.set("consentGranted", "true");
  form.set("mode", started.storageMode);
  const saveResponse = await worker.fetch(new Request("http://localhost/api/practice/recording", { method: "POST", body: form }), runtimeEnv, runtimeContext);
  assert.equal(saveResponse.status, 200);

  const listResponse = await worker.fetch(new Request(`http://localhost/api/practice/recording?sessionId=${started.snapshot.sessionId}&mode=${started.storageMode}&kind=shadow`), runtimeEnv, runtimeContext);
  assert.equal(listResponse.status, 200);
  const saved = await listResponse.json();
  assert.equal(saved.attempts.length, 1);
  assert.equal(saved.attempts[0].attemptNumber, 2);
  assert.equal("score" in saved.attempts[0], false);
});

test("shares only anonymized text with opt-in consent and supports withdrawal", async () => {
  const worker = await loadWorker("community-flow");
  const startResponse = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start", languagePackId: "lang_en_us_v1" }),
  }), runtimeEnv, runtimeContext);
  const started = await startResponse.json();
  const response = await worker.fetch(new Request("http://localhost/api/practice", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "respond", sessionId: started.snapshot.sessionId, storageMode: started.storageMode, text: "My name is Jordan Smith. I work at Acme Global, and my email is jordan@example.com. I enjoy collaborative work and solving difficult problems." }),
  }), runtimeEnv, runtimeContext);
  const continued = await response.json();
  const learner = continued.turns.find((turn) => turn.role === "learner");

  const previewResponse = await worker.fetch(new Request("http://localhost/api/community", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "preview", sessionId: started.snapshot.sessionId, messageId: learner.id, storageMode: started.storageMode }),
  }), runtimeEnv, runtimeContext);
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.doesNotMatch(preview.preview.text, /Jordan|Acme|jordan@example/i);
  assert.ok(preview.preview.redactions.length >= 3);

  const refused = await worker.fetch(new Request("http://localhost/api/community", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "share", sessionId: started.snapshot.sessionId, messageId: learner.id, storageMode: started.storageMode, reviewedText: preview.preview.text }),
  }), runtimeEnv, runtimeContext);
  assert.equal(refused.status, 403);

  const shareResponse = await worker.fetch(new Request("http://localhost/api/community", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "share", sessionId: started.snapshot.sessionId, messageId: learner.id, storageMode: started.storageMode, reviewedText: preview.preview.text, reviewConfirmed: true, consentConfirmed: true }),
  }), runtimeEnv, runtimeContext);
  assert.equal(shareResponse.status, 200);
  const shared = await shareResponse.json();
  assert.ok(shared.withdrawalCode);
  assert.equal("contributorKey" in shared.example, false);
  assert.equal("audioStorageKey" in shared.example, false);

  const listUrl = `http://localhost/api/community?objectiveId=obj_en_warmup&mode=${started.storageMode}`;
  const listed = await (await worker.fetch(new Request(listUrl), runtimeEnv, runtimeContext)).json();
  assert.ok(listed.examples.some((example) => example.id === shared.example.id));
  assert.doesNotMatch(JSON.stringify(listed), /Jordan|Acme|jordan@example/i);

  const withdrawResponse = await worker.fetch(new Request("http://localhost/api/community", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "withdraw", storageMode: started.storageMode, withdrawalCode: shared.withdrawalCode }),
  }), runtimeEnv, runtimeContext);
  assert.equal(withdrawResponse.status, 200);
  const after = await (await worker.fetch(new Request(listUrl), runtimeEnv, runtimeContext)).json();
  assert.equal(after.examples.some((example) => example.id === shared.example.id), false);
});
