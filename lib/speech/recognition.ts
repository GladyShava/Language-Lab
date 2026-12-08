export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly 0: { transcript: string };
}

export interface SpeechRecognitionEventLike extends Event {
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike extends Event {
  readonly error?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechCaptureOptions {
  createRecognition: () => SpeechRecognitionLike;
  lang: string;
  onTranscript: (text: string) => void;
  onUnavailable: (reason: string) => void;
  initialText?: string;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
}

interface RecognitionSegment {
  recognition: SpeechRecognitionLike;
  text: string;
  stopping: boolean;
  stopTimer: unknown;
}

/** One learner response, potentially spanning several browser recognition sessions. */
export function createSpeechCapture(options: SpeechCaptureOptions) {
  const schedule = options.schedule ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const cancel = options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let state: "idle" | "running" | "paused" | "finishing" | "finished" | "disposed" = "idle";
  let committedText = options.initialText?.trim() ?? "";
  let current: RecognitionSegment | null = null;
  let restartTimer: unknown;
  let unavailable = false;
  let finishPromise: Promise<void> | undefined;
  let resolveFinish: (() => void) | undefined;

  function cancelRestart() {
    if (restartTimer !== undefined) cancel(restartTimer);
    restartTimer = undefined;
  }

  function detach(segment: RecognitionSegment) {
    if (segment.stopTimer !== undefined) cancel(segment.stopTimer);
    segment.recognition.onresult = null;
    segment.recognition.onerror = null;
    segment.recognition.onend = null;
  }

  function settleFinish() {
    if (state !== "disposed") state = "finished";
    resolveFinish?.();
    resolveFinish = undefined;
  }

  function endSegment(segment: RecognitionSegment) {
    if (current !== segment) return;
    detach(segment);
    committedText = [committedText, segment.text].filter(Boolean).join(" ").trim();
    current = null;
    if (state === "finishing") {
      settleFinish();
    } else if (state === "running" && !unavailable) {
      restartTimer = schedule(() => {
        restartTimer = undefined;
        if (state === "running" && !current && !unavailable) beginSegment();
      }, 200);
    }
  }

  function stopSegment(segment: RecognitionSegment) {
    if (segment.stopping) return;
    segment.stopping = true;
    // Browsers can omit onend on service failures. Never strand Send or End Conversation.
    segment.stopTimer = schedule(() => {
      if (current !== segment || state === "finished" || state === "disposed") return;
      if (!unavailable) {
        unavailable = true;
        options.onUnavailable("finalization-timeout");
      }
      endSegment(segment);
    }, 1500);
    try {
      segment.recognition.stop();
    } catch {
      endSegment(segment);
    }
  }

  function beginSegment() {
    if (current || unavailable || state !== "running") return;
    let recognition: SpeechRecognitionLike;
    try {
      recognition = options.createRecognition();
    } catch {
      unavailable = true;
      options.onUnavailable("start-failed");
      return;
    }
    const segment: RecognitionSegment = { recognition, text: "", stopping: false, stopTimer: undefined };
    current = segment;
    recognition.lang = options.lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      if (current !== segment || state === "finished" || state === "disposed") return;
      const parts: string[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        parts.push(event.results[index][0].transcript.trim());
      }
      segment.text = parts.filter(Boolean).join(" ");
      options.onTranscript([committedText, segment.text].filter(Boolean).join(" ").trim());
    };
    recognition.onerror = (event) => {
      if (current !== segment || state === "finished" || state === "disposed") return;
      if (event.error === "no-speech" || event.error === "aborted") return;
      unavailable = true;
      options.onUnavailable(event.error ?? "recognition-failed");
      stopSegment(segment);
    };
    recognition.onend = () => endSegment(segment);
    try {
      recognition.start();
    } catch {
      unavailable = true;
      detach(segment);
      current = null;
      options.onUnavailable("start-failed");
    }
  }

  return {
    start() {
      if (state !== "idle") return;
      state = "running";
      beginSegment();
    },
    pause() {
      if (state !== "running") return;
      state = "paused";
      cancelRestart();
      if (current) stopSegment(current);
    },
    resume() {
      if (state !== "paused") return;
      state = "running";
      // A stopped recognizer may still deliver its final words before onend.
      if (!current) beginSegment();
    },
    finish(): Promise<void> {
      if (finishPromise) return finishPromise;
      if (state === "finished" || state === "disposed") return Promise.resolve();
      finishPromise = new Promise<void>((resolve) => { resolveFinish = resolve; });
      state = "finishing";
      cancelRestart();
      if (current) stopSegment(current);
      else settleFinish();
      return finishPromise;
    },
    dispose() {
      state = "disposed";
      cancelRestart();
      const segment = current;
      current = null;
      if (segment) {
        detach(segment);
        if (!segment.stopping) {
          try { segment.recognition.stop(); } catch { /* Already ended by the browser. */ }
        }
      }
      settleFinish();
    },
  };
}
