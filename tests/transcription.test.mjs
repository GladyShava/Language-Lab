import assert from "node:assert/strict";
import test from "node:test";

const upstreamUrl = "https://createai.example.test/query";
const runtimeEnv = {
  ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  CREATEAI_SERVICE_TOKEN: "test-transcription-token",
  CREATEAI_BASE_URL: "https://createai.example.test",
};
const runtimeContext = { waitUntil() {}, passThroughOnException() {} };
let requestNumber = 0;

async function loadWorker() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-transcription`);
  const worker = (await import(workerUrl.href)).default;
  // Vinext installs its fetch wrapper lazily on the first request. Warm it up
  // before mocking fetch so no test can accidentally call the real network.
  await worker.fetch(new Request("http://localhost/api/transcription"), runtimeEnv, runtimeContext);
  return worker;
}

function audioForm({ bytes = new Uint8Array([1, 2, 3, 4]), type = "audio/webm;codecs=opus", localeTag = "es-ES" } = {}) {
  const form = new FormData();
  form.set("audio", new File([bytes], "response.webm", { type }));
  form.set("localeTag", localeTag);
  return form;
}

function transcriptionRequest(body = audioForm(), headers = {}) {
  return new Request("http://localhost/api/transcription", {
    method: "POST",
    headers: { origin: "http://localhost", "x-forwarded-for": `transcription-test-${++requestNumber}`, ...headers },
    body,
  });
}

function multipartAudioRequest(audioSize) {
  // Explicit bytes avoid Node's large File-backed FormData stream remaining
  // pending during a direct worker invocation without an HTTP server.
  const boundary = "transcription-size-boundary";
  const encoder = new TextEncoder();
  const prefix = encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="localeTag"\r\n\r\nes-ES\r\n--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="response.webm"\r\nContent-Type: audio/webm\r\n\r\n`);
  const suffix = encoder.encode(`\r\n--${boundary}--\r\n`);
  const bytes = new Uint8Array(prefix.length + audioSize + suffix.length);
  bytes.set(prefix);
  bytes.set(suffix, bytes.length - suffix.length);
  return transcriptionRequest(bytes, { "content-type": `multipart/form-data; boundary=${boundary}` });
}

async function withUpstream(mock, run, env = {}) {
  const worker = await loadWorker();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    assert.equal(url, upstreamUrl, "tests must never contact a live transcription provider");
    calls.push({ url, init });
    return mock(input, init);
  };
  try {
    return await run((request) => worker.fetch(request, { ...runtimeEnv, ...env }, runtimeContext), calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const upstreamJson = (body) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

test("transcribes a recorded response through the documented CreateAI audio interface", async () => {
  await withUpstream(() => upstreamJson({ response: "  Me gusta cocinar con mi familia.  " }), async (send, calls) => {
    const response = await send(transcriptionRequest());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { text: "Me gusta cocinar con mi familia." });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(calls.length, 1);
    const { init } = calls[0];
    assert.equal(init.method, "POST");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-transcription-token");
    const payload = JSON.parse(init.body);
    assert.equal(payload.action, "query");
    assert.equal(payload.endpoint, "audio");
    assert.equal(payload.request_source, "override_params");
    assert.equal(payload.model_provider, "openai");
    assert.equal(payload.model_name, "whisper-1");
    assert.equal(payload.audio_file, "data:audio/webm;base64,AQIDBA==");
    assert.match(payload.query, /Spanish/);
    assert.match(payload.query, /do not translate/);
    assert.deepEqual(payload.model_params, {});
    assert.deepEqual(payload.response_format, { type: "json" });
    assert.equal(payload.enable_history, false);
    assert.equal(payload.enable_search, false);
    assert.ok(init.signal instanceof AbortSignal);
    assert.doesNotMatch(JSON.stringify([...response.headers]), /test-transcription-token/);
  });
});

test("accepts Safari MP4 recordings and preserves non-Latin transcript text", async () => {
  await withUpstream(() => upstreamJson({ response: "我喜欢和朋友一起学习。" }), async (send, calls) => {
    const response = await send(transcriptionRequest(audioForm({ type: "audio/mp4", localeTag: "zh-CN" })));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).text, "我喜欢和朋友一起学习。");
    assert.match(JSON.parse(calls[0].init.body).audio_file, /^data:audio\/mp4;base64,/);
  });
});

test("rejects malformed uploads, unsupported languages and invalid audio without calling CreateAI", async () => {
  await withUpstream(() => { throw new Error("Unexpected upstream call"); }, async (send, calls) => {
    const noFile = new FormData();
    noFile.set("localeTag", "en-US");
    const invalidRequests = [
      transcriptionRequest("not multipart", { "content-type": "application/json" }),
      transcriptionRequest(noFile),
      transcriptionRequest(audioForm({ type: "text/plain" })),
      transcriptionRequest(audioForm({ localeTag: "not-a-supported-locale" })),
      transcriptionRequest(audioForm({ bytes: new Uint8Array() })),
    ];
    for (const request of invalidRequests) {
      const response = await send(request);
      assert.equal(response.status, 400);
      assert.equal(typeof (await response.json()).error, "string");
    }
    assert.equal(calls.length, 0);
  });
});

test("accepts a 2 MB audio response within the route limit", async () => {
  await withUpstream(() => upstreamJson({ response: "Me gusta aprender idiomas." }), async (send, calls) => {
    const response = await send(multipartAudioRequest(2 * 1024 * 1024));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { text: "Me gusta aprender idiomas." });
    assert.equal(calls.length, 1);
  });
});

test("rejects oversized recording uploads before calling CreateAI", async () => {
  await withUpstream(() => { throw new Error("Unexpected upstream call"); }, async (send, calls) => {
    const response = await send(multipartAudioRequest(3 * 1024 * 1024 + 1));
    assert.equal(response.status, 413);
    // The framework may reject its body-size limit before our route's 3 MB
    // guard; either layer must reject the upload without a provider request.
    assert.match(await response.text(), /Payload Too Large|shorter response/i);
    assert.equal(calls.length, 0);
  });
});

test("rejects cross-origin requests including protocol changes", async () => {
  await withUpstream(() => { throw new Error("Unexpected upstream call"); }, async (send, calls) => {
    for (const origin of ["https://other.example", "https://localhost", "not-an-origin"]) {
      const response = await send(transcriptionRequest(audioForm(), { origin }));
      assert.equal(response.status, 403);
    }
    assert.equal(calls.length, 0);
  });
});

test("returns a useful configuration error without exposing service credentials", async () => {
  await withUpstream(() => { throw new Error("Unexpected upstream call"); }, async (send, calls) => {
    const response = await send(transcriptionRequest());
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /not configured/);
    assert.equal(calls.length, 0);
  }, { CREATEAI_SERVICE_TOKEN: "" });
});

test("reports no speech without submitting an empty transcript", async () => {
  await withUpstream(() => upstreamJson({ response: " \n\t " }), async (send) => {
    const response = await send(transcriptionRequest());
    assert.equal(response.status, 422);
    const payload = await response.json();
    assert.match(payload.error, /No speech was detected/);
    assert.equal("text" in payload, false);
  });
});

test("rejects undocumented or malformed upstream response shapes", async () => {
  for (const body of [{ text: "This is not the documented response envelope" }, { response: { text: "nested text" } }, null]) {
    await withUpstream(() => upstreamJson(body), async (send) => {
      const response = await send(transcriptionRequest());
      assert.equal(response.status, 502);
      assert.equal("text" in await response.json(), false);
    });
  }
  await withUpstream(() => new Response("not-json"), async (send) => {
    const response = await send(transcriptionRequest());
    assert.equal(response.status, 502);
  });
});

test("does not expose upstream errors, audio, or credentials when CreateAI fails", async () => {
  await withUpstream(() => new Response("secret-upstream-detail test-transcription-token AQIDBA==", { status: 403 }), async (send) => {
    const response = await send(transcriptionRequest());
    assert.equal(response.status, 502);
    const body = await response.text();
    assert.match(body, /try again/);
    assert.doesNotMatch(body, /secret-upstream-detail|test-transcription-token|AQIDBA==/);
  });
});

test("keeps network and timeout failures retryable", async () => {
  for (const error of [new TypeError("fetch failed"), new DOMException("timed out", "TimeoutError")]) {
    await withUpstream(() => { throw error; }, async (send) => {
      const response = await send(transcriptionRequest());
      assert.equal(response.status, 502);
      const payload = await response.json();
      assert.match(payload.error, /has not been sent; please try again/);
      if (error.name === "TimeoutError") assert.match(payload.error, /took too long/);
    });
  }
});

test("rate limits repeated requests before sending audio upstream", async () => {
  await withUpstream(() => { throw new Error("Unexpected upstream call"); }, async (send, calls) => {
    for (let index = 0; index < 30; index++) {
      const response = await send(transcriptionRequest(new FormData(), { "x-forwarded-for": "transcription-rate-limit-test" }));
      assert.equal(response.status, 400);
    }
    const limited = await send(transcriptionRequest(audioForm(), { "x-forwarded-for": "transcription-rate-limit-test" }));
    assert.equal(limited.status, 429);
    assert.equal(calls.length, 0);
  });
});
