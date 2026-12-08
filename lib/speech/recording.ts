interface MicrophoneRecordingOptions {
  getUserMedia: () => Promise<MediaStream>;
  createRecorder: (stream: MediaStream) => MediaRecorder;
  createAudioContext?: () => AudioContext;
  onVoiceLevel?: (rms: number) => void;
  scheduleMeter?: (callback: () => void, delayMs: number) => unknown;
  cancelMeter?: (handle: unknown) => void;
}

function stopTracks(stream: MediaStream) {
  stream.getTracks().forEach((track) => {
    try { track.stop(); } catch { /* Continue releasing the remaining tracks. */ }
  });
}

/** Prepare capture first so callers can attach handlers before starting the recorder. */
export async function createMicrophoneRecording(options: MicrophoneRecordingOptions) {
  const stream = await options.getUserMedia();
  let recorder: MediaRecorder;
  try {
    recorder = options.createRecorder(stream);
  } catch (error) {
    stopTracks(stream);
    throw error;
  }

  const schedule = options.scheduleMeter ?? ((callback, delayMs) => setInterval(callback, delayMs));
  const cancel = options.cancelMeter ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>));
  let context: AudioContext | null = null;
  let meterTimer: unknown;
  let disposed = false;
  let started = false;

  function stopMeter() {
    if (meterTimer !== undefined) cancel(meterTimer);
    meterTimer = undefined;
    const previous = context;
    context = null;
    if (previous && previous.state !== "closed") {
      try { void previous.close().catch(() => undefined); } catch { /* The meter is optional. */ }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopMeter();
    recorder.ondataavailable = null;
    recorder.onstop = null;
    recorder.onerror = null;
    if (recorder.state !== "inactive") {
      try { recorder.stop(); } catch { /* Release tracks even if stopping fails. */ }
    }
    stopTracks(stream);
  }

  function startMeter() {
    if (!options.createAudioContext || !options.onVoiceLevel) return;
    try {
      context = options.createAudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(stream).connect(analyser);
      const levels = new Uint8Array(analyser.fftSize);
      if (context.state === "suspended") void context.resume().catch(() => undefined);
      meterTimer = schedule(() => {
        try {
          analyser.getByteTimeDomainData(levels);
          let energy = 0;
          for (const level of levels) energy += ((level - 128) / 128) ** 2;
          options.onVoiceLevel?.(Math.sqrt(energy / levels.length));
        } catch {
          stopMeter();
        }
      }, 100);
    } catch {
      // Recording and transcription still work when volume analysis is unavailable.
      stopMeter();
    }
  }

  return {
    stream,
    recorder,
    start(timeslice = 1000) {
      if (disposed) throw new Error("The voice recorder is no longer available.");
      if (started) return;
      try {
        recorder.start(timeslice);
        started = true;
      } catch (error) {
        dispose();
        throw error;
      }
      startMeter();
    },
    stopMeter,
    dispose,
  };
}

export function microphoneErrorMessage(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Microphone permission is blocked. Allow microphone access in your browser, then try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found. Connect or enable a microphone, then try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Your microphone could not start. Close other apps using it or choose another microphone, then try again.";
  }
  if (name === "NotSupportedError" || name === "ReferenceError") {
    return "This browser cannot record audio. Use a browser that supports microphone recording.";
  }
  if (name === "AbortError") return "Microphone startup was interrupted. Please try again.";
  return "The voice recorder could not start. Try connecting your microphone again.";
}
