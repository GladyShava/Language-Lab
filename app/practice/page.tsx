"use client";

import Link from "next/link";
import { FormEvent, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ConversationTurn } from "@/lib/conversation/types";
import { defaultLanguagePackId, listLanguagePackDefinitions } from "@/lib/language-packs/registry";
import type { PracticeStorageMode } from "@/lib/practice/store";
import { readPracticeBackup, savePracticeBackup } from "@/lib/practice/recovery";
import { readLocalRecording, saveLocalRecording } from "@/lib/practice/local-recordings";
import { loadBrowserVoices, selectMayaVoice } from "@/lib/speech/browser-voice";
import { createSpeechCapture, type SpeechRecognitionLike } from "@/lib/speech/recognition";
import { resolveResponseTranscript, usableResponseText } from "@/lib/speech/response-transcript";
import { createMicrophoneRecording, microphoneErrorMessage } from "@/lib/speech/recording";
import { normalizePracticePace, practicePaces, preparationSecondsFor, schedulePreparationStep, type PracticePace } from "@/lib/practice/pace";
import { getQuestionPreviewPrompt, questionPreviewInvitation } from "@/lib/practice/question-preview";
import { PracticeBackContext } from "../components/PracticeBackContext";

const languagePacks = listLanguagePackDefinitions();

interface PracticeSnapshot {
  kind?: "trial";
  sessionId: string;
  languagePackId: string;
  localeTag: string;
  objectiveId: string;
  title: string;
  status: "active" | "completed";
  turns: ConversationTurn[];
}

interface SessionPracticeIdentity {
  firstName: string;
  participantKey: string;
}

type MayaVoiceMode = "api" | "browser" | "text";

type ProcessingStage = "transcribing-response" | "sending-response" | "saving-recording" | "maya-responding" | null;

interface PendingRecordingUpload {
  id: string;
  blob: Blob;
  sessionId: string;
  messageId: string;
  durationMs: number;
  localPlaybackUrl: string;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

export default function PracticePage() {
  const setPracticeBackAction = useContext(PracticeBackContext);
  const [selectedPackId, setSelectedPackId] = useState<string>(defaultLanguagePackId);
  const [firstName, setFirstName] = useState("");
  const [readinessStep, setReadinessStep] = useState(0);
  const [sessionIdentity, setSessionIdentity] = useState<SessionPracticeIdentity | null>(null);
  const [snapshot, setSnapshot] = useState<PracticeSnapshot | null>(null);
  const [storageMode, setStorageMode] = useState<PracticeStorageMode>("memory");
  const [response, setResponse] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState(false);
  const [recordingConsent, setRecordingConsent] = useState(true);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedPreviewUrl, setRecordedPreviewUrl] = useState("");
  const [voiceDetected, setVoiceDetected] = useState(false);
  const [transcriptNeedsReview, setTranscriptNeedsReview] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState("Your microphone will connect automatically. Begin speaking after the beep.");
  const [playbackUrls, setPlaybackUrls] = useState<Record<string, string>>({});
  const [countdown, setCountdown] = useState<number | null>(null);
  const [practiceMinutes, setPracticeMinutes] = useState(5);
  const [practicePace, setPracticePace] = useState<PracticePace>("slow");
  const [remainingSeconds, setRemainingSeconds] = useState(5 * 60);
  const [timeExpired, setTimeExpired] = useState(false);
  const [recordingFinalizing, setRecordingFinalizing] = useState(false);
  const [isMayaSpeaking, setIsMayaSpeaking] = useState(false);
  const [canRecord, setCanRecord] = useState(false);
  const [preparationSeconds, setPreparationSeconds] = useState<number | null>(null);
  const [mayaVoiceMode, setMayaVoiceMode] = useState<MayaVoiceMode>("text");
  const [isQuestionPreview, setIsQuestionPreview] = useState(false);
  const [revealedCoachTurns, setRevealedCoachTurns] = useState<string[]>([]);
  const [processingStage, setProcessingStage] = useState<ProcessingStage>(null);
  const [pendingRecordingUploads, setPendingRecordingUploads] = useState<PendingRecordingUpload[]>([]);
  const [recordingSaveError, setRecordingSaveError] = useState("");
  const [recordingUploadRetrying, setRecordingUploadRetrying] = useState(false);
  const [microphoneStarting, setMicrophoneStarting] = useState(false);
  const [microphoneRetryAvailable, setMicrophoneRetryAvailable] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const conversationEnd = useRef<HTMLDivElement>(null);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const microphoneRecording = useRef<Awaited<ReturnType<typeof createMicrophoneRecording>> | null>(null);
  const recordingStartedAt = useRef(0);
  const speechCapture = useRef<ReturnType<typeof createSpeechCapture> | null>(null);
  const transcriptText = useRef("");
  const browserTranscriptIncomplete = useRef(false);
  const voicedSamples = useRef(0);
  const completionCelebrated = useRef(false);
  const completionAudioContext = useRef<AudioContext | null>(null);
  const preparationTriggered = useRef(false);
  const preparationCancelled = useRef(false);
  const autoSendPending = useRef(false);
  const submissionLock = useRef(false);
  const pendingRecordingUploadsRef = useRef<PendingRecordingUpload[]>([]);
  const pausedRef = useRef(false);
  const recordingPausedAt = useRef(0);
  const recordingPausedDuration = useRef(0);
  const mayaAudio = useRef<HTMLAudioElement | null>(null);
  const mayaAudioCache = useRef(new Map<string, string>());
  const mayaSpeechRun = useRef(0);
  const snapshotRef = useRef<PracticeSnapshot | null>(null);
  const finishing = useRef(false);
  const recordingStopped = useRef<((blob: Blob) => void) | null>(null);
  const lastRecordedBlob = useRef<Blob | null>(null);
  const transcriptionFinished = useRef<Promise<void>>(Promise.resolve());
  const responseAttemptId = useRef<string | undefined>(undefined);
  const previewQuestionIndex = useRef(0);
  const practiceStarting = useRef(false);

  const editPracticeSettings = useCallback(() => {
    if (busy || practiceStarting.current || snapshotRef.current) return;
    setSessionIdentity(null);
    setReadinessStep(0);
    setError("");
  }, [busy]);

  useEffect(() => {
    if (!sessionIdentity || snapshot) return;
    setPracticeBackAction?.(() => editPracticeSettings);
    return () => setPracticeBackAction?.(null);
  }, [sessionIdentity, snapshot, editPracticeSettings, setPracticeBackAction]);

  function rememberSnapshot(next: PracticeSnapshot, mode = storageMode, pendingResponse?: string) {
    snapshotRef.current = next;
    setSnapshot(next);
    if (next.kind === "trial") return;
    if (!savePracticeBackup({ snapshot: next, mode, firstName: sessionIdentity?.firstName, participantKey: sessionIdentity?.participantKey, practiceMinutes, practicePace, remainingSeconds, pendingResponse, pendingResponseId: pendingResponse ? responseAttemptId.current : undefined })) {
      setRecordingSaveError("This browser could not save a recovery copy. Keep this tab open until you download your report.");
    }
  }

  useEffect(() => {
    const backup = readPracticeBackup();
    if (!backup || backup.snapshot.status === "completed") return;
    let active = true;
    const recoveredPace = normalizePracticePace(backup.practicePace);
    const recoveredDelay = preparationSecondsFor(recoveredPace);
    snapshotRef.current = backup.snapshot;
    setSnapshot(backup.snapshot); setStorageMode(backup.mode);
    setSessionIdentity({ firstName: backup.firstName ?? "there", participantKey: backup.participantKey ?? crypto.randomUUID() });
    setSelectedPackId(backup.snapshot.languagePackId);
    setPracticeMinutes(backup.practiceMinutes ?? 5); setRemainingSeconds(backup.remainingSeconds ?? 300);
    setPracticePace(recoveredPace);
    setMayaVoiceMode(typeof window.Audio !== "undefined" ? "api" : "text");
    pausedRef.current = true; setIsPaused(true); setCanRecord(true);
    setPreparationSeconds(backup.pendingResponse ? null : recoveredDelay);
    setRevealedCoachTurns(backup.snapshot.turns.filter(turn => turn.role === "coach").map(turn => turn.id));
    if (backup.pendingResponse) {
      setRecordingFinalizing(true);
      responseAttemptId.current = backup.pendingResponseId;
      updateResponse(usableResponseText(backup.pendingResponse));
      browserTranscriptIncomplete.current = !usableResponseText(backup.pendingResponse);
      setTranscriptNeedsReview(!usableResponseText(backup.pendingResponse));
      void readLocalRecording(backup.snapshot.sessionId, "pending").then(blob => {
        if (!active || finishing.current) return;
        if (!blob) { setPreparationSeconds(recoveredDelay); return; }
        lastRecordedBlob.current = blob; setRecordedBlob(blob); setVoiceDetected(true);
        setRecordedPreviewUrl(URL.createObjectURL(blob)); setPreparationSeconds(null);
      }).catch(() => { if (active && !finishing.current) setPreparationSeconds(recoveredDelay); })
        .finally(() => { if (active) setRecordingFinalizing(false); });
    }
    setError("Your conversation was recovered on this device. Resume when you are ready, or end it to view your report.");
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const current = snapshotRef.current;
    // Wait for recovered setup state before rewriting its saved settings.
    if (!current || current.kind === "trial" || !sessionIdentity) return;
    const previous = readPracticeBackup(current.sessionId);
    savePracticeBackup({ ...previous, snapshot: current, mode: storageMode, firstName: sessionIdentity?.firstName, participantKey: sessionIdentity?.participantKey, practiceMinutes, practicePace, remainingSeconds });
  }, [remainingSeconds, practiceMinutes, practicePace, storageMode, sessionIdentity]);

  const selectedPack = languagePacks.find((definition) => definition.pack.id === selectedPackId) ?? languagePacks[0];
  const preparationDelay = preparationSecondsFor(practicePace);
  const readinessCards = [
    { title: "Start and listen", description: "Select Start. Maya will ask the first question. Listen until she finishes speaking." },
    {
      title: preparationDelay === 0 ? "Answer right after Maya" : `Take ${preparationDelay} seconds to prepare`,
      description: preparationDelay === 0
        ? "Fast pace has no preparation countdown. After Maya finishes her question, your microphone will connect and you will hear the beep."
        : `After Maya finishes, a ${preparationDelay}-second timer will begin. Use this time to think about your answer.`,
    },
    { title: "Speak after the beep", description: "When you hear the beep, start speaking—recording begins automatically." },
    { title: "Send your response", description: "When you finish speaking, select Send Response. Maya will listen and continue the conversation." },
  ];
  const turnState = isPaused
    ? { label: "Paused", title: "Conversation paused", detail: "Select Resume Conversation when you are ready to continue." }
    : processingStage === "transcribing-response"
    ? { label: "Transcribing", title: "Understanding your response", detail: "Your recording is being transcribed before Maya continues." }
    : processingStage === "sending-response"
    ? { label: "Sending", title: "Sending your response", detail: "Your answer is being submitted once. Please wait." }
    : processingStage === "saving-recording"
    ? { label: "Saving", title: "Saving your recording", detail: "Your answer is saved. We are attaching your voice for replay." }
    : processingStage === "maya-responding"
    ? { label: "Maya is responding", title: "Maya is preparing the next question", detail: "Listen when Maya begins speaking." }
    : microphoneStarting
    ? { label: "Connecting", title: "Connecting your microphone", detail: "If your browser asks, allow microphone access to begin recording." }
    : microphoneRetryAvailable
    ? { label: "Action needed", title: "Microphone access is needed", detail: "Allow microphone access, then select Try Microphone Again." }
    : preparationSeconds !== null && preparationSeconds > 0
    ? { label: "Prepare", title: `Recording starts in ${preparationSeconds} seconds`, detail: "Think about your answer. Begin speaking after the beep." }
    : !canRecord && !recordedBlob
    ? { label: "Listen", title: isMayaSpeaking ? "Maya is speaking" : "Wait for the beep", detail: "Recording will unlock when Maya finishes her question." }
    : isRecording
    ? { label: "Listening", title: "Speak naturally", detail: "Select Send Response when you finish your answer." }
    : recordedBlob && transcriptNeedsReview
      ? { label: "Review", title: "Your recording is safe", detail: "Try sending it again, record another answer, or type your response below." }
    : recordedBlob && voiceDetected
      ? { label: "Response ready", title: "Ready to send", detail: voiceNotice }
      : recordedBlob
        ? { label: "Try again", title: "No speech detected", detail: voiceNotice }
    : { label: "Your turn", title: "Answer Maya out loud", detail: "Take your time. You can replay your answer before sending it." };

  useEffect(() => { conversationEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [snapshot?.turns.length, busy]);
  useEffect(() => {
    if (!isRecording || isPaused) return;
    const timer = window.setInterval(() => setRecordingSeconds(Math.max(0, Math.floor((Date.now() - recordingStartedAt.current - recordingPausedDuration.current) / 1000))), 500);
    return () => window.clearInterval(timer);
  }, [isRecording, isPaused]);
  useEffect(() => {
    if (!autoSendPending.current || !recordedBlob || recordingFinalizing || isRecording || busy || finishing.current || isPaused) return;
    const timer = window.setTimeout(() => {
      if (!autoSendPending.current) return;
      autoSendPending.current = false;
      void submitResponse();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [recordedBlob, recordingFinalizing, isRecording, busy, response, isPaused]);
  useEffect(() => {
    if (preparationSeconds === null || completed || finishing.current) return;
    return schedulePreparationStep({
      remainingSeconds: preparationSeconds,
      paused: isPaused,
      onTick: (next) => {
        if (!pausedRef.current && !finishing.current) setPreparationSeconds((current) => current === null ? null : next);
      },
      onReady: () => {
        if (preparationTriggered.current || pausedRef.current || preparationCancelled.current || finishing.current) return;
        preparationTriggered.current = true;
        setPreparationSeconds(null);
        void startRecording();
      },
    });
  }, [preparationSeconds, isPaused, completed]);
  useEffect(() => {
    if (!snapshot || isQuestionPreview || completed || countdown !== null || timeExpired || isPaused) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((current) => {
        if (current <= 1) {
          setTimeExpired(true);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [snapshot, isQuestionPreview, completed, countdown, timeExpired, isPaused]);
  useEffect(() => () => {
    speechCapture.current?.dispose();
    microphoneRecording.current?.dispose();
    mayaSpeechRun.current += 1;
    mayaAudio.current?.pause();
    mayaAudio.current = null;
    mayaAudioCache.current.forEach((url) => URL.revokeObjectURL(url));
    mayaAudioCache.current.clear();
    window.speechSynthesis?.cancel();
    const celebrationContext = completionAudioContext.current;
    completionAudioContext.current = null;
    if (celebrationContext && celebrationContext.state !== "closed") void celebrationContext.close().catch(() => undefined);
    pendingRecordingUploadsRef.current.forEach((upload) => URL.revokeObjectURL(upload.localPlaybackUrl));
  }, []);
  useEffect(() => {
    if (countdown === null || !snapshot || isPaused) return;
    const timer = window.setTimeout(() => {
      if (countdown > 0) { setCountdown((value) => value === null ? null : value - 1); return; }
      setCountdown(null);
      const opening = snapshot.turns[0];
      if (opening) void speakMayaText(opening.text, snapshot.localeTag, cueStudentTurn);
    }, countdown > 0 ? 1000 : 500);
    return () => window.clearTimeout(timer);
  }, [countdown, snapshot, mayaVoiceMode, isPaused]);
  useEffect(() => { pendingRecordingUploadsRef.current = pendingRecordingUploads; }, [pendingRecordingUploads]);

  function clearRecording() {
    lastRecordedBlob.current = null;
    autoSendPending.current = false;
    speechCapture.current?.dispose();
    speechCapture.current = null;
    microphoneRecording.current?.dispose();
    microphoneRecording.current = null;
    mediaRecorder.current = null;
    transcriptionFinished.current = Promise.resolve();
    recordingPausedAt.current = 0;
    recordingPausedDuration.current = 0;
    if (recordedPreviewUrl) URL.revokeObjectURL(recordedPreviewUrl);
    setRecordingFinalizing(false);
    setRecordedBlob(null);
    setRecordedPreviewUrl("");
    setRecordingSeconds(0);
    setVoiceDetected(false);
    setTranscriptNeedsReview(false);
    browserTranscriptIncomplete.current = false;
    setVoiceNotice("Your microphone will connect automatically. Begin speaking after the beep.");
  }

  function playCompletionClap() {
    if (completionCelebrated.current) return;
    completionCelebrated.current = true;
    try {
      const context = completionAudioContext.current && completionAudioContext.current.state !== "closed"
        ? completionAudioContext.current
        : new AudioContext();
      completionAudioContext.current = context;
      if (context.state === "suspended") void context.resume().catch(() => undefined);
      const clapTimes = [0, 0.16, 0.34, 0.56, 0.82];
      clapTimes.forEach((offset, clapIndex) => {
        const duration = 0.09;
        const sampleCount = Math.ceil(context.sampleRate * duration);
        const buffer = context.createBuffer(1, sampleCount, context.sampleRate);
        const samples = buffer.getChannelData(0);
        for (let index = 0; index < sampleCount; index += 1) {
          const envelope = Math.exp(-index / (context.sampleRate * 0.018));
          samples[index] = (Math.random() * 2 - 1) * envelope;
        }
        const source = context.createBufferSource();
        const filter = context.createBiquadFilter();
        const gain = context.createGain();
        source.buffer = buffer;
        filter.type = "bandpass";
        filter.frequency.value = 1100 + clapIndex * 120;
        filter.Q.value = 0.8;
        gain.gain.value = 0.22;
        source.connect(filter).connect(gain).connect(context.destination);
        source.start(context.currentTime + offset);
      });
    } catch {
      // The visual completion message remains available if audio is blocked.
    }
  }

  function cueStudentTurn() {
    if (finishing.current || snapshotRef.current?.status === "completed") return;
    clearRecording();
    updateResponse("");
    setError("");
    setCanRecord(true);
    preparationTriggered.current = false;
    preparationCancelled.current = false;
    setPreparationSeconds(preparationDelay);
  }

  async function playRecordingStartBeep() {
    try {
      const context = completionAudioContext.current && completionAudioContext.current.state !== "closed"
        ? completionAudioContext.current
        : new AudioContext();
      completionAudioContext.current = context;
      if (context.state === "suspended") await context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(1040, context.currentTime);
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.2, context.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.25);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(context.currentTime);
      oscillator.stop(context.currentTime + 0.26);
      await new Promise((resolve) => window.setTimeout(resolve, 320));
    } catch {
      // Recording still begins if the device blocks the cue sound.
    }
  }

  function stopMayaPlayback() {
    mayaSpeechRun.current += 1;
    mayaAudio.current?.pause();
    mayaAudio.current = null;
    window.speechSynthesis?.cancel();
    setIsMayaSpeaking(false);
  }

  async function loadEnhancedMayaAudio(text: string, localeTag: string): Promise<string> {
    const cacheKey = `${localeTag}\u0000${text}`;
    const cached = mayaAudioCache.current.get(cacheKey);
    if (cached) return cached;
    const response = await fetch("/api/speech", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, localeTag }),
    });
    if (!response.ok) throw new Error("Enhanced voice unavailable");
    const blob = await response.blob();
    if (!blob.type.startsWith("audio/") || !blob.size) throw new Error("Invalid enhanced voice audio");
    const url = URL.createObjectURL(blob);
    mayaAudioCache.current.set(cacheKey, url);
    return url;
  }

  function speakWithBrowserVoice(text: string, localeTag: string, run: number, onFinished?: () => void) {
    if (typeof window.speechSynthesis === "undefined" || typeof window.SpeechSynthesisUtterance === "undefined") {
      if (mayaSpeechRun.current === run) {
        setMayaVoiceMode("text");
        setIsMayaSpeaking(false);
        setError("Maya's voice could not play. Her question is shown so you can continue practicing.");
        onFinished?.();
      }
      return;
    }
    void loadBrowserVoices().then((voices) => {
      if (mayaSpeechRun.current !== run) return;
      const utterance = new SpeechSynthesisUtterance(text);
      const mayaVoice = selectMayaVoice(voices, localeTag);
      if (!mayaVoice) {
        setMayaVoiceMode("text"); setIsMayaSpeaking(false);
        setError("A voice for your practice language is unavailable on this device. Maya's question is shown so you can continue.");
        onFinished?.(); return;
      }
      utterance.voice = mayaVoice;
      utterance.lang = mayaVoice?.lang ?? localeTag;
      utterance.rate = 0.94;
      utterance.pitch = 1;
      utterance.onstart = () => { if (mayaSpeechRun.current === run) setIsMayaSpeaking(true); };
      utterance.onend = () => {
        if (mayaSpeechRun.current !== run) return;
        setIsMayaSpeaking(false);
        onFinished?.();
      };
      utterance.onerror = () => {
        if (mayaSpeechRun.current !== run) return;
        setMayaVoiceMode("text");
        setIsMayaSpeaking(false);
        setError("Maya's voice could not play. Her question is shown so you can continue practicing.");
        onFinished?.();
      };
      window.speechSynthesis.speak(utterance);
      if (pausedRef.current) window.speechSynthesis.pause();
    });
  }

  async function speakMayaText(text: string, localeTag: string, onFinished?: () => void): Promise<void> {
    if (mayaVoiceMode === "text") { onFinished?.(); return; }
    stopMayaPlayback();
    const run = mayaSpeechRun.current;
    try {
      const audioUrl = await loadEnhancedMayaAudio(text, localeTag);
      if (mayaSpeechRun.current !== run) return;
      const audio = new Audio(audioUrl);
      mayaAudio.current = audio;
      audio.onplay = () => { if (mayaSpeechRun.current === run) setIsMayaSpeaking(true); };
      audio.onended = () => {
        if (mayaSpeechRun.current !== run) return;
        mayaAudio.current = null;
        setIsMayaSpeaking(false);
        onFinished?.();
      };
      audio.onerror = () => {
        if (mayaSpeechRun.current !== run) return;
        mayaAudio.current = null;
        speakWithBrowserVoice(text, localeTag, run, onFinished);
      };
      if (pausedRef.current) {
        setIsMayaSpeaking(true);
        return;
      }
      await audio.play();
    } catch {
      if (mayaSpeechRun.current === run) speakWithBrowserVoice(text, localeTag, run, onFinished);
    }
  }

  function updateResponse(value: string) {
    transcriptText.current = value;
    setResponse(value);
  }

  function startSpeechTranscription() {
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      browserTranscriptIncomplete.current = true;
      setVoiceNotice("Your voice is being recorded. It will be transcribed when you send your response.");
      return;
    }

    speechCapture.current = createSpeechCapture({
      createRecognition: () => new Recognition(),
      lang: selectedPack.pack.localeTag,
      onTranscript: (text) => {
        updateResponse(text);
        if (text) setVoiceDetected(true);
        setVoiceNotice("Listening… your words are appearing below as you speak.");
      },
      onUnavailable: () => {
        browserTranscriptIncomplete.current = true;
        setVoiceNotice("Your voice is being recorded. It will be transcribed when you send your response.");
      },
    });
    speechCapture.current.start();
  }

  async function startRecording() {
    if (!canRecord || isMayaSpeaking || pausedRef.current || finishing.current) return;
    setError(""); setMicrophoneStarting(true); setMicrophoneRetryAvailable(false);
    let capture: Awaited<ReturnType<typeof createMicrophoneRecording>> | undefined;
    const trialCapture = snapshotRef.current?.kind === "trial";
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new DOMException("Audio recording is unavailable in this browser.", "NotSupportedError");
      }
      capture = await createMicrophoneRecording({
        getUserMedia: () => navigator.mediaDevices.getUserMedia({ audio: true }),
        createRecorder: (stream) => {
          const mimeType = typeof MediaRecorder.isTypeSupported !== "function" ? ""
            : MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm"
              : MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "";
          try {
            return new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 48_000 });
          } catch {
            return mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
          }
        },
        createAudioContext: () => new AudioContext(),
        onVoiceLevel: (level) => { if (!pausedRef.current && level > 0.018) voicedSamples.current += 1; },
      });
      if (pausedRef.current || finishing.current) {
        capture.dispose();
        if (pausedRef.current && !finishing.current) { preparationTriggered.current = false; setPreparationSeconds(0); }
        return;
      }
      const activeCapture = capture;
      const recorder = capture.recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: recorder.mimeType });
        activeCapture.dispose();
        if (microphoneRecording.current === activeCapture) microphoneRecording.current = null;
        await transcriptionFinished.current;
        if (!trialCapture && recordingConsent && snapshotRef.current) await saveLocalRecording(snapshotRef.current.sessionId, "pending", blob).catch(() => {
          setRecordingSaveError("This recording could not be backed up on your device. Keep this tab open while saving it.");
        });
        lastRecordedBlob.current = blob;
        setRecordedBlob(blob);
        setRecordedPreviewUrl(URL.createObjectURL(blob));
        setRecordingFinalizing(false);
        recordingStopped.current?.(blob); recordingStopped.current = null;
      };
      const startedAt = Date.now();
      capture.start();
      clearRecording();
      updateResponse("");
      responseAttemptId.current = undefined;
      microphoneRecording.current = capture;
      mediaRecorder.current = recorder;
      recordingStartedAt.current = startedAt;
      voicedSamples.current = 0;
      pausedRef.current = false;
      recordingPausedAt.current = 0;
      recordingPausedDuration.current = 0;
      setIsRecording(true);
      if (!trialCapture) startSpeechTranscription();
      await playRecordingStartBeep();
    } catch (caught) {
      capture?.dispose();
      if (microphoneRecording.current === capture) { microphoneRecording.current = null; mediaRecorder.current = null; }
      setIsRecording(false);
      setMicrophoneRetryAvailable(true);
      setError(microphoneErrorMessage(caught));
    } finally {
      setMicrophoneStarting(false);
    }
  }

  function stopRecording() {
    transcriptionFinished.current = speechCapture.current?.finish() ?? Promise.resolve();
    if (recordingPausedAt.current) {
      recordingPausedDuration.current += Date.now() - recordingPausedAt.current;
      recordingPausedAt.current = 0;
    }
    if (mediaRecorder.current && mediaRecorder.current.state !== "inactive") {
      autoSendPending.current = !finishing.current;
      setRecordingFinalizing(true);
      mediaRecorder.current.stop();
    }
    microphoneRecording.current?.stopMeter();
    setRecordingSeconds(Math.max(1, Math.floor((Date.now() - recordingStartedAt.current - recordingPausedDuration.current) / 1000)));
    setIsRecording(false);
    const detected = Boolean(transcriptText.current.trim()) || voicedSamples.current >= 3;
    setVoiceDetected(detected);
    setVoiceNotice("Recording complete. Checking your response before Maya continues.");
  }

  function toggleConversationPause() {
    if (!snapshot || completed || busy || recordingFinalizing || microphoneStarting) return;
    if (!isPaused) {
      pausedRef.current = true;
      setIsPaused(true);
      if (isMayaSpeaking || mayaAudio.current) {
        mayaAudio.current?.pause();
        window.speechSynthesis?.pause();
      }
      if (isRecording) {
        recordingPausedAt.current = Date.now();
        if (mediaRecorder.current?.state === "recording") mediaRecorder.current.pause();
        speechCapture.current?.pause();
      }
      return;
    }

    pausedRef.current = false;
    setIsPaused(false);
    if (isMayaSpeaking || mayaAudio.current) {
      if (mayaAudio.current?.paused) void mayaAudio.current.play().catch(() => undefined);
      else window.speechSynthesis?.resume();
    }
    if (isRecording) {
      if (recordingPausedAt.current) recordingPausedDuration.current += Date.now() - recordingPausedAt.current;
      recordingPausedAt.current = 0;
      if (mediaRecorder.current?.state === "paused") mediaRecorder.current.resume();
      speechCapture.current?.resume();
    }
  }

  function replayTurn(turn: ConversationTurn) {
    if (isRecording || busy || recordingFinalizing || isMayaSpeaking) return;
    stopMayaPlayback();
    const audioUrl = playbackUrls[turn.id];
    if (turn.role === "learner" && audioUrl) { void new Audio(audioUrl).play(); return; }
    if (turn.role === "coach") {
      if (mayaVoiceMode === "text") {
        setRevealedCoachTurns((current) => current.includes(turn.id) ? current : [...current, turn.id]);
        setError("Maya's local voice is unavailable in this browser. Her question is shown so you can continue practicing.");
        return;
      }
      void speakMayaText(turn.text, snapshot?.localeTag ?? selectedPack.pack.localeTag);
      return;
    }
    setError("This learner response has no saved recording to replay.");
  }

  function speakCoachTurn(turn: ConversationTurn | undefined, onFinished?: () => void) {
    if (!turn) { onFinished?.(); return; }
    if (mayaVoiceMode === "text") {
      setRevealedCoachTurns((current) => current.includes(turn.id) ? current : [...current, turn.id]);
      onFinished?.();
      return;
    }
    void speakMayaText(turn.text, snapshot?.localeTag ?? selectedPack.pack.localeTag, onFinished);
  }

  async function uploadRecording(
    blob: Blob,
    sessionId: string,
    messageId: string,
    durationMs: number,
    attempt: number,
  ): Promise<string> {
    const diagnostic = { attempt, durationMs, sizeBytes: blob.size, mimeType: blob.type || "unknown" };
    console.info("[Beyond Hello] Recording upload started", diagnostic);
    const extension = blob.type.includes("mp4") ? "mp4" : "webm";
    const form = new FormData();
    form.set("audio", blob, `response-${messageId}.${extension}`);
    form.set("sessionId", sessionId);
    form.set("messageId", messageId);
    form.set("durationMs", String(durationMs));
    form.set("consentGranted", "true");
    form.set("mode", storageMode);
    form.set("clientUploadId", crypto.randomUUID());

    let upload: Response;
    try {
      upload = await fetch("/api/practice/recording", { method: "POST", body: form });
    } catch (caught) {
      console.error("[Beyond Hello] Recording upload failed before an HTTP response", { ...diagnostic, failureLocation: "browser-or-network", error: caught instanceof Error ? caught.message : "Unknown network error" });
      throw new Error("The conversation was saved, but the recording could not reach the server.");
    }

    const responseText = await upload.text();
    let audioData: { error?: string; recording?: { playbackUrl: string }; diagnosticId?: string } = {};
    try { audioData = responseText ? JSON.parse(responseText) as typeof audioData : {}; } catch { /* A hosting layer may return a non-JSON error page. */ }
    if (!upload.ok || !audioData.recording) {
      console.error("[Beyond Hello] Recording upload was rejected", { ...diagnostic, failureLocation: "application-or-deployment", httpStatus: upload.status, diagnosticId: audioData.diagnosticId ?? upload.headers.get("x-recording-diagnostic-id") });
      throw new Error(audioData.error ?? (upload.status === 413
        ? "The conversation was saved, but this recording was too large for the server."
        : "The conversation was saved, but its recording could not be stored for replay."));
    }
    console.info("[Beyond Hello] Recording upload completed", { ...diagnostic, httpStatus: upload.status, diagnosticId: audioData.diagnosticId ?? upload.headers.get("x-recording-diagnostic-id") });
    return audioData.recording.playbackUrl;
  }

  async function uploadRecordingWithRetry(blob: Blob, sessionId: string, messageId: string, durationMs: number): Promise<string> {
    try {
      return await uploadRecording(blob, sessionId, messageId, durationMs, 1);
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, 500));
      return uploadRecording(blob, sessionId, messageId, durationMs, 2);
    }
  }

  async function retryPendingRecordings() {
    if (recordingUploadRetrying || !pendingRecordingUploads.length) return;
    setRecordingUploadRetrying(true);
    setRecordingSaveError("");
    const stillPending: PendingRecordingUpload[] = [];
    for (const pending of pendingRecordingUploads) {
      try {
        const playbackUrl = await uploadRecordingWithRetry(pending.blob, pending.sessionId, pending.messageId, pending.durationMs);
        setPlaybackUrls((current) => ({ ...current, [pending.messageId]: playbackUrl }));
        URL.revokeObjectURL(pending.localPlaybackUrl);
      } catch (caught) {
        stillPending.push(pending);
        setRecordingSaveError(caught instanceof Error ? caught.message : "The recording still could not be saved. Your conversation and local recording remain available on this page.");
      }
    }
    setPendingRecordingUploads(stillPending);
    setRecordingUploadRetrying(false);
  }

  async function startPractice(mode: "full" | "preview" = "full") {
    if (busy || practiceStarting.current) return;
    if (!sessionIdentity) { setError("Set up this practice session before starting the interview."); return; }
    const preview = mode === "preview";
    stopMayaPlayback();
    preparationCancelled.current = true;
    preparationTriggered.current = false;
    responseAttemptId.current = undefined;
    updateResponse("");
    setPreparationSeconds(null);
    setRecordingSaveError("");
    setProcessingStage(null);
    setMicrophoneStarting(false);
    setMicrophoneRetryAvailable(false);
    setIsPaused(false);
    pausedRef.current = false;
    setCountdown(null);
    completionCelebrated.current = false;
    Object.values(playbackUrls).filter((url) => url.startsWith("blob:")).forEach((url) => URL.revokeObjectURL(url));
    setPlaybackUrls({});
    clearRecording();
    try {
      const celebrationContext = completionAudioContext.current && completionAudioContext.current.state !== "closed"
        ? completionAudioContext.current
        : new AudioContext();
      completionAudioContext.current = celebrationContext;
      if (celebrationContext.state === "suspended") void celebrationContext.resume().catch(() => undefined);
    } catch {
      completionAudioContext.current = null;
    }
    if (!preview) window.localStorage.setItem("opi_active_language_pack", selectedPackId);
    practiceStarting.current = true;
    setBusy(true); setError("");
    try {
      let data: { snapshot: PracticeSnapshot; storageMode: PracticeStorageMode };
      if (preview) {
        // A trial stays in this tab and never creates a saved practice session.
        const objective = selectedPack.objectives.find((item) => item.slug === "tell-me-about-yourself") ?? selectedPack.objectives[0];
        data = {
          storageMode: "memory",
          snapshot: {
            kind: "trial",
            sessionId: `trial-${crypto.randomUUID()}`,
            languagePackId: selectedPackId,
            localeTag: selectedPack.pack.localeTag,
            objectiveId: objective.id,
            title: "Try a question",
            status: "active",
            turns: [{ id: crypto.randomUUID(), role: "coach", text: getQuestionPreviewPrompt(selectedPack.pack.localeTag, previewQuestionIndex.current++), sequence: 1, occurredAt: new Date().toISOString() }],
          },
        };
      } else {
        const request = await fetch("/api/practice", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "start", languagePackId: selectedPackId, participantName: sessionIdentity.firstName, participantKey: sessionIdentity.participantKey, practiceMinutes }),
        });
        const started = await request.json() as { error?: string; snapshot: PracticeSnapshot; storageMode: PracticeStorageMode };
        if (!request.ok) throw new Error(started.error ?? "Could not start practice.");
        data = started;
      }
      setIsQuestionPreview(preview);
      const canUseEnhancedVoice = typeof window.Audio !== "undefined";
      const canUseBrowserVoice = typeof window.speechSynthesis !== "undefined"
        && typeof window.SpeechSynthesisUtterance !== "undefined";
      const nextVoiceMode: MayaVoiceMode = canUseEnhancedVoice ? "api" : canUseBrowserVoice ? "browser" : "text";
      setMayaVoiceMode(nextVoiceMode);
      const voiceError = canUseEnhancedVoice || canUseBrowserVoice ? "" : "This browser cannot play Maya's voice. Her question is shown so you can continue practicing.";
      const opening = data.snapshot.turns.find((turn) => turn.role === "coach");
      setRevealedCoachTurns(nextVoiceMode === "text" && opening ? [opening.id] : []);
      setCanRecord(false);
      setPreparationSeconds(null);
      setRemainingSeconds(practiceMinutes * 60); setTimeExpired(false); setRecordingFinalizing(false);
      rememberSnapshot(data.snapshot, data.storageMode); setStorageMode(data.storageMode); setCompleted(false); setCountdown(3); setError(voiceError);
      if (!preview) window.localStorage.setItem("opi_last_session", JSON.stringify({ sessionId: data.snapshot.sessionId, mode: data.storageMode }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start practice.");
    }
    finally { practiceStarting.current = false; setBusy(false); }
  }

  function completeSessionSetup(selectedMinutes = practiceMinutes) {
    if (busy) return;
    const sanitizedFirstName = firstName.trim().replace(/[^\p{L}\p{M}' -]/gu, "").split(/\s+/)[0].slice(0, 40);
    if (!sanitizedFirstName) { setError("Enter the name you would like Maya to use."); return; }
    setError("");
    setFirstName(sanitizedFirstName);
    setPracticeMinutes(selectedMinutes);
    setRemainingSeconds(selectedMinutes * 60);
    setReadinessStep(0);
    setSessionIdentity({ firstName: sanitizedFirstName, participantKey: crypto.randomUUID() });
  }

  function submitSessionSetup(event: FormEvent) {
    event.preventDefault();
    completeSessionSetup();
  }

  async function submitResponse(ending = false, capturedBlob = recordedBlob): Promise<boolean> {
    const snapshot = snapshotRef.current;
    if (!snapshot || !capturedBlob || (!ending && (busy || isRecording || recordingFinalizing)) || submissionLock.current) return false;
    submissionLock.current = true;
    autoSendPending.current = false;
    if (snapshot.kind === "trial") {
      // The microphone demonstration needs no learner transcription or report.
      preparationCancelled.current = true;
      setPreparationSeconds(null);
      setCanRecord(false);
      clearRecording();
      updateResponse("");
      rememberSnapshot({ ...snapshot, status: "completed", turns: [] });
      setCompleted(true);
      setProcessingStage(null);
      setError("");
      submissionLock.current = false;
      void speakMayaText(questionPreviewInvitation, "en-US");
      return true;
    }
    const responseBlob = capturedBlob;
    const responseDurationMs = recordingStartedAt.current ? Math.max(1000, Date.now() - recordingStartedAt.current - recordingPausedDuration.current) : recordingSeconds * 1000;
    let responseText = usableResponseText(transcriptText.current.trim() || response.trim());
    let learnerText = responseText || "[Spoken response recorded. Automatic transcript unavailable.]";
    responseAttemptId.current ??= crypto.randomUUID();
    rememberSnapshot(snapshot, storageMode, browserTranscriptIncomplete.current ? "[Spoken response recorded. Automatic transcript unavailable.]" : learnerText);
    setBusy(true); setCanRecord(false); setError(""); setProcessingStage(responseText && !browserTranscriptIncomplete.current ? "sending-response" : "transcribing-response");
    try {
      responseText = await resolveResponseTranscript(responseBlob, snapshot.localeTag, responseText, fetch, browserTranscriptIncomplete.current);
      learnerText = responseText;
      browserTranscriptIncomplete.current = false;
      rememberSnapshot(snapshot, storageMode, learnerText);
      setTranscriptNeedsReview(false);
      updateResponse("");
      setProcessingStage("sending-response");
      const request = await fetch("/api/practice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "respond", responseId: responseAttemptId.current, sessionId: snapshot.sessionId, storageMode, snapshot, text: responseText, hasRecording: true, completeAfterResponse: ending || timeExpired, practiceMinutes, remainingSeconds }),
      });
      const data = await request.json() as { error?: string; snapshot?: PracticeSnapshot; turns: ConversationTurn[]; completed?: boolean };
      if (!request.ok) throw new Error(data.error ?? "Could not save your response.");
      responseAttemptId.current = undefined;
      rememberSnapshot(data.snapshot ?? { ...snapshot, status: data.completed ? "completed" : snapshot.status, turns: [...snapshot.turns, ...data.turns] });
      const coachTurn = data.turns.find((turn) => turn.role === "coach");

      const learnerTurn = data.turns.find((turn) => turn.role === "learner");
      if (learnerTurn && recordingConsent) await saveLocalRecording(snapshot.sessionId, learnerTurn.id, responseBlob).catch(() => undefined);
      if (learnerTurn && recordingConsent) {
        setProcessingStage("saving-recording");
        try {
          const playbackUrl = await uploadRecordingWithRetry(responseBlob, snapshot.sessionId, learnerTurn.id, responseDurationMs);
          setPlaybackUrls((current) => ({ ...current, [learnerTurn.id]: playbackUrl }));
        } catch (caught) {
          const localPlaybackUrl = URL.createObjectURL(responseBlob);
          setPlaybackUrls((current) => ({ ...current, [learnerTurn.id]: localPlaybackUrl }));
          setPendingRecordingUploads((current) => [...current, { id: crypto.randomUUID(), blob: responseBlob, sessionId: snapshot.sessionId, messageId: learnerTurn.id, durationMs: responseDurationMs, localPlaybackUrl }]);
          setRecordingSaveError(caught instanceof Error ? caught.message : "Your conversation was saved, but its recording could not be stored for replay.");
        }
      } else if (learnerTurn) {
        setPlaybackUrls((current) => ({ ...current, [learnerTurn.id]: URL.createObjectURL(responseBlob) }));
      }
      clearRecording();
      lastRecordedBlob.current = null;
      if (data.completed) {
        setProcessingStage(null);
        setCompleted(true);
        if (!ending) speakCoachTurn(coachTurn, playCompletionClap);
      } else {
        setProcessingStage("maya-responding");
        speakCoachTurn(coachTurn, () => { setProcessingStage(null); cueStudentTurn(); });
      }
      return true;
    } catch (caught) {
      setProcessingStage(null);
      updateResponse(usableResponseText(learnerText));
      setTranscriptNeedsReview(browserTranscriptIncomplete.current || !usableResponseText(learnerText));
      setCanRecord(true);
      setError(caught instanceof Error ? `${caught.message} Your recording is still available—select Send Response to try again.` : "Your response could not be sent. Your recording is still available—select Send Response to try again.");
      return false;
    }
    finally { setBusy(false); submissionLock.current = false; }
  }

  async function sendResponse(event: FormEvent) {
    event.preventDefault();
    autoSendPending.current = false;
    await submitResponse();
  }

  async function finishPractice() {
    if (!snapshotRef.current || snapshotRef.current.kind === "trial" || busy || finishing.current) return;
    finishing.current = true;
    preparationCancelled.current = true; autoSendPending.current = false;
    setPreparationSeconds(null); setCountdown(null); setCanRecord(false);
    stopMayaPlayback(); pausedRef.current = false; setIsPaused(false);
    setBusy(true); setError("");
    try {
      let blob = lastRecordedBlob.current ?? recordedBlob;
      if (mediaRecorder.current && mediaRecorder.current.state !== "inactive") {
        const stopped = new Promise<Blob>(resolve => { recordingStopped.current = resolve; });
        stopRecording();
        blob = await stopped;
      }
      if (blob && !await submitResponse(true, blob)) {
        const current = snapshotRef.current!;
        const learner: ConversationTurn = { id: crypto.randomUUID(), role: "learner", text: transcriptText.current.trim() || "[Spoken response recorded. Automatic transcript unavailable.]", sequence: current.turns.length + 1, occurredAt: new Date().toISOString() };
        rememberSnapshot({ ...current, turns: [...current.turns, learner] }, "memory");
        setStorageMode("memory");
        if (recordingConsent) await saveLocalRecording(current.sessionId, learner.id, blob).catch(() => undefined);
      }
      let current = snapshotRef.current!;
      if (current.status !== "completed") {
        const request = await fetch("/api/practice", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "complete", sessionId: current.sessionId, storageMode, snapshot: current, practiceMinutes, remainingSeconds }),
        });
        const data = await request.json() as { error?: string; snapshot?: PracticeSnapshot; completed?: boolean; turns?: ConversationTurn[] };
        if (!request.ok) throw new Error(data.error ?? "Could not finish this practice.");
        const closingTurns = data.turns ?? [];
        current = data.snapshot ?? { ...current, status: "completed", turns: [...current.turns, ...closingTurns] };
        rememberSnapshot(current); setCompleted(true);
      }
      window.location.assign(`/transcript?sessionId=${current.sessionId}&mode=${storageMode}`);
    } catch {
      const current = snapshotRef.current!;
      const { conversationProvider } = await import("@/lib/conversation/provider");
      const text = await conversationProvider.createClosingTurn({ ...current, timing: { plannedDurationMinutes: practiceMinutes, remainingSeconds: 0 } });
      const closing: ConversationTurn = { id: crypto.randomUUID(), role: "coach", text, sequence: current.turns.length + 1, occurredAt: new Date().toISOString() };
      rememberSnapshot({ ...current, status: "completed", turns: [...current.turns, closing] }, "memory");
      setCompleted(true);
      window.location.assign(`/transcript?sessionId=${current.sessionId}&mode=memory`);
    }
    finally { setBusy(false); finishing.current = false; }
  }

  function confirmEndConversation() {
    if (busy || recordingFinalizing || microphoneStarting) return;
    if (!window.confirm("End this conversation now? Your current response will be saved before your report opens.")) return;
    void finishPractice();
  }

  if (!sessionIdentity) {
    return (
      <main className="workspace-page practice-setup-page session-setup-page compact-setup">
        <section className="session-setup-card practice-studio" aria-labelledby="session-setup-title">
          <aside className="practice-studio-intro" aria-labelledby="practice-studio-title">
            <div>
              <span className="eyebrow">YOUR CONVERSATION STUDIO</span>
              <h2 id="practice-studio-title">Find your voice.<em>One conversation at a time.</em></h2>
              <p className="practice-studio-invitation">A little practice can open a world of possibility.</p>
            </div>
            <div className="practice-studio-partner">
              <span className="practice-studio-portrait" aria-hidden="true" />
              <p><span>YOUR AI CONVERSATION PARTNER</span><strong>Maya</strong></p>
            </div>
            <ol className="practice-studio-path" aria-label="Your practice journey">
              <li><span>01</span>Make it yours</li>
              <li><span>02</span>Have a conversation</li>
              <li><span>03</span>Listen back and grow</li>
            </ol>
          </aside>
          <div className="practice-studio-controls">
          <header className="session-setup-header">
            <h1 id="session-setup-title">Begin Your Practice</h1>
            <p>A few quick details to personalize your conversation with Maya.</p>
          </header>
          <form className="session-setup-form" onSubmit={submitSessionSetup}>
            <div className="setup-identity-fields">
            <label htmlFor="practice-first-name">
              <span>What is your first name?</span>
              <input id="practice-first-name" value={firstName} onChange={(event) => setFirstName(event.target.value)} maxLength={40} autoComplete="given-name" placeholder="Your first name" autoFocus required />
            </label>
            <label htmlFor="practice-language">
              <span>Which language would you like to practice?</span>
              <select id="practice-language" value={selectedPackId} onChange={(event) => setSelectedPackId(event.target.value)}>
                {languagePacks.map((definition) => <option key={definition.pack.id} value={definition.pack.id}>{definition.pack.displayName} · {definition.pack.nativeName}</option>)}
              </select>
            </label>
            </div>
            <fieldset className="compact-duration">
              <legend>How long would you like to practice?</legend>
              <label className="duration-adjustment" htmlFor="session-practice-duration">
                <span>Adjust duration <output htmlFor="session-practice-duration">{practiceMinutes} {practiceMinutes === 1 ? "minute" : "minutes"}</output></span>
                <input id="session-practice-duration" type="range" min="1" max="20" step="1" value={practiceMinutes} onChange={(event) => setPracticeMinutes(Number(event.target.value))} />
                <small>1–20 minutes</small>
              </label>
            </fieldset>
            <fieldset className="practice-pace" aria-describedby="practice-pace-hint">
              <legend>How fast would you like to practice?</legend>
              <div className="pace-options">
                {practicePaces.map((pace) => (
                  <label className="pace-option" htmlFor={`practice-pace-${pace.value}`} key={pace.value}>
                    <input id={`practice-pace-${pace.value}`} type="radio" name="practice-pace" value={pace.value} aria-label={`${pace.label}, ${pace.preparationSeconds === 0 ? "no preparation countdown" : `${pace.preparationSeconds} seconds to prepare`}`} checked={practicePace === pace.value} onChange={() => setPracticePace(pace.value)} />
                    <span><strong>{pace.label}</strong><small>{pace.preparationSeconds === 0 ? "No wait" : `${pace.preparationSeconds} sec`}</small></span>
                  </label>
                ))}
              </div>
              <p id="practice-pace-hint">Preparation time after each question.</p>
            </fieldset>
            <button className="button button-gold compact-setup-action" disabled={busy || !firstName.trim()}>Continue</button>
          </form>
          {error && <p className="form-error" role="alert">{error}</p>}
          <small className="session-privacy-note">Your name is used only for this practice. No account needed.</small>
          </div>
        </section>
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main className="workspace-page practice-setup-page ready-start-page">
        <section className="preconversation-card" aria-labelledby="preconversation-title">
          <div className="preconversation-maya" aria-label="Maya, your AI conversation partner">
            <span className="preconversation-avatar" aria-hidden="true"><img src="/maya-portrait.png" alt="" /></span>
            <div>
              <span>YOUR AI CONVERSATION PARTNER</span>
              <strong>Maya</strong>
            </div>
          </div>
          <div className="preconversation-content">
            <span className="eyebrow">HOW IT WORKS</span>
            <h1 id="preconversation-title">{sessionIdentity.firstName}, here&apos;s how your conversation will work.</h1>
            <div className="readiness-progress" aria-label={`Instruction ${readinessStep + 1} of ${readinessCards.length}`}>
              <span>{readinessStep + 1} of {readinessCards.length}</span>
              <div aria-hidden="true">
                {readinessCards.map((card, index) => <i key={card.title} className={index <= readinessStep ? "active" : ""} />)}
              </div>
            </div>
            <article className="readiness-flashcard" aria-live="polite">
              <span className="readiness-card-number" aria-hidden="true">{String(readinessStep + 1).padStart(2, "0")}</span>
              <div>
                <h2>{readinessCards[readinessStep].title}</h2>
                <p>{readinessCards[readinessStep].description}</p>
              </div>
            </article>
            <div className="readiness-navigation">
              {readinessStep === 0 && <button className="button button-quiet" type="button" onClick={editPracticeSettings} disabled={busy}>Back to settings</button>}
              {readinessStep > 0 && readinessStep < readinessCards.length - 1 && <button className="button button-quiet" type="button" onClick={() => setReadinessStep((current) => Math.max(0, current - 1))}>Previous</button>}
              {readinessStep < readinessCards.length - 1 ? (
                <button className="button button-gold readiness-next" type="button" onClick={() => setReadinessStep((current) => Math.min(readinessCards.length - 1, current + 1))}>Next</button>
              ) : (
                <div className="preconversation-actions">
                  <button className="button button-gold preconversation-start" type="button" onClick={() => void startPractice("full")} disabled={busy}><span>{busy ? "Preparing..." : "Start Conversation"}</span><span aria-hidden="true">→</span></button>
                  <div className="readiness-secondary-actions">
                    <button className="button button-quiet readiness-back" type="button" onClick={() => setReadinessStep((current) => Math.max(0, current - 1))}><span aria-hidden="true">←</span> Previous</button>
                    <button className="button button-quiet preconversation-preview" type="button" onClick={() => void startPractice("preview")} disabled={busy}>Try one question first</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
        {error && <p className="form-error setup-error" role="alert">{error}</p>}
      </main>
    );
  }

  return (
    <main className="workspace-page conversation-page">
      <div className="workspace-heading conversation-heading">
        <div>
          <span className="eyebrow">{isQuestionPreview ? "ONE-QUESTION PREVIEW" : `${selectedPack.pack.displayName.toUpperCase()} PRACTICE`}</span>
          <h1>Conversation with Maya</h1>
          <p>{completed && isQuestionPreview ? "Choose what feels right for you." : <>Listen to Maya&apos;s question, then answer naturally in your own words.</>}</p>
        </div>
        {!completed && <div className="conversation-heading-actions">
          <button className={isPaused ? "button button-gold pause-conversation" : "button button-quiet pause-conversation"} type="button" onClick={toggleConversationPause} disabled={busy || recordingFinalizing || microphoneStarting}>{isPaused ? "Resume Conversation" : "Pause Conversation"}</button>
          {!isQuestionPreview && <button className="text-link" onClick={confirmEndConversation} disabled={busy || recordingFinalizing || microphoneStarting}>End Conversation</button>}
        </div>}
      </div>
      <div className="conversation-layout">
        {countdown !== null ? (
          <section className="interview-countdown" aria-live="assertive">
            <span className="eyebrow eyebrow-light">INTERVIEW STARTING</span>
            <strong>{countdown > 0 ? countdown : "Listen"}</strong>
            <p>{countdown > 0 ? "Get ready to hear Maya’s first question." : "Maya is about to begin."}</p>
          </section>
        ) : (
        <section className="conversation-card" aria-label="Practice conversation">
          <div className={isPaused ? "interviewer-bar paused" : isMayaSpeaking ? "interviewer-bar speaking" : "interviewer-bar"}>
            <span className="interviewer-avatar" aria-hidden="true"><img src="/maya-portrait.png" alt="" /></span>
            <span><strong>Maya</strong></span>
            {!isQuestionPreview && <time className={timeExpired ? "conversation-timer expired" : "conversation-timer"} dateTime={`PT${remainingSeconds}S`} aria-live="polite">
              {timeExpired ? "Time complete" : `${String(Math.floor(remainingSeconds / 60)).padStart(2, "0")}:${String(remainingSeconds % 60).padStart(2, "0")}`}
            </time>}
            <span className="speaking-status" role="status" aria-live="polite">
              <span className="speaking-bars" aria-hidden="true"><i /><i /><i /></span>
              {isPaused ? "Conversation paused" : isMayaSpeaking ? "Maya is speaking" : completed && isQuestionPreview ? "Your next step" : canRecord ? "Your turn" : "Wait for the beep"}
            </span>
          </div>
          {isPaused && <div className="conversation-paused-notice" role="status"><strong>Conversation paused</strong><span>Maya, the timer, and your recording will continue when you select Resume Conversation.</span></div>}
          {!(completed && isQuestionPreview) && <div className="message-stream" aria-live="polite">
            {snapshot.turns.map((turn) => {
              const coachTextHidden = turn.role === "coach" && mayaVoiceMode !== "text" && !revealedCoachTurns.includes(turn.id);
              return <div className={`message-row ${turn.role}`} key={turn.id}>
                <span className="message-speaker">{turn.role === "coach" ? "Maya" : "You"}</span>
                <div className={coachTextHidden ? "message-bubble audio-question" : "message-bubble"}><p>{coachTextHidden ? "Listen to Maya’s question" : turn.text}</p>{turn.role === "learner" && playbackUrls[turn.id] && <audio className="inline-audio" controls src={playbackUrls[turn.id]} preload="metadata" />}<div className="message-meta"><button type="button" disabled={isRecording || busy || recordingFinalizing || isMayaSpeaking || isPaused} onClick={() => replayTurn(turn)}>{turn.role === "learner" && playbackUrls[turn.id] ? "Replay my voice" : "Listen Again"}</button>{coachTextHidden && <button type="button" onClick={() => setRevealedCoachTurns((current) => [...current, turn.id])}>Show Words</button>}</div></div>
              </div>;
            })}
            {busy && !completed && <div className="message-row coach"><span className="message-speaker">Maya</span><div className="message-bubble thinking"><span /><span /><span /><p>{processingStage === "transcribing-response" ? "Transcribing your response…" : processingStage === "saving-recording" ? "Saving your recording…" : processingStage === "maya-responding" ? "Preparing the next question…" : "Receiving your response…"}</p></div></div>}
            <div ref={conversationEnd} />
          </div>}
          {completed && isQuestionPreview ? (
            <div className="conversation-complete question-preview-complete" role="status" aria-live="polite">
              <div className="preview-complete-mark" aria-hidden="true">✓</div>
              <div className="completion-copy"><span className="completion-label">Practice question complete</span><strong>You tried a question with Maya.</strong><p>{questionPreviewInvitation}</p></div>
              <div className="completion-actions"><button type="button" className="button button-gold" onClick={() => void startPractice("full")} disabled={busy}>Begin full conversation</button><button type="button" className="button button-quiet" onClick={() => void startPractice("preview")} disabled={busy}>Try another question</button></div>
            </div>
          ) : completed ? (
            <div className="conversation-complete" role="status" aria-live="polite">
              <div className="completion-celebration" aria-hidden="true"><span>👏</span><span>👏</span></div>
              <div className="completion-copy"><span className="completion-label">Conversation complete</span><strong>Great work completing your conversation practice.</strong><p>Regular speaking practice is part of developing confidence and proficiency. Your descriptive practice feedback, transcript, and saved voice recordings are ready.</p></div>
              <div className="completion-actions"><Link className="button button-gold" href={`/transcript?sessionId=${snapshot.sessionId}&mode=${storageMode}`}>View my feedback report</Link><Link className="button button-quiet" href={`/transcript?sessionId=${snapshot.sessionId}&mode=${storageMode}`}>Review conversation</Link></div>
            </div>
          ) : (
            <form className="response-composer" onSubmit={sendResponse}>
              {timeExpired && <div className="time-limit-notice" role="status"><strong>Practice time complete</strong><span>Finish your current answer. Maya will close the interview after it is sent.</span></div>}
              <div className="turn-panel-heading" aria-live="polite">
                <span className={recordedBlob && !voiceDetected || microphoneRetryAvailable ? "turn-state attention" : "turn-state"}>{turnState.label}</span>
                <div><strong>{turnState.title}</strong><p>{turnState.detail}</p></div>
              </div>
              <div className={isRecording ? "voice-capture voice-first-capture recording" : preparationSeconds !== null && preparationSeconds > 0 ? "voice-capture voice-first-capture preparing" : "voice-capture voice-first-capture"}>
                <button type="button" className={isRecording ? "record-button active" : "record-button"} onClick={isRecording ? stopRecording : microphoneRetryAvailable ? () => void startRecording() : undefined} disabled={isPaused || busy || microphoneStarting || (!isRecording && !microphoneRetryAvailable)}>
                  <span className="microphone-mark" aria-hidden="true">{isRecording ? "■" : "●"}</span>
                  <span>{isRecording ? "Send Response" : microphoneStarting ? "Connecting microphone…" : microphoneRetryAvailable ? "Try Microphone Again" : preparationSeconds !== null && preparationSeconds > 0 ? `Starting in ${preparationSeconds}` : preparationSeconds === 0 ? isPaused ? "Ready to resume" : "Getting ready…" : recordedBlob ? busy ? "Sending response" : "Response recorded" : "Waiting for Maya"}</span>
                </button>
                {preparationSeconds !== null && preparationSeconds > 0 && <div className="recording-preparation" role="timer" aria-live="assertive"><strong>{preparationSeconds}</strong><span>Prepare your answer<small>Recording begins after the beep.</small></span></div>}
                {recordedPreviewUrl && !isRecording && !isQuestionPreview && <div className="voice-preview"><audio controls src={recordedPreviewUrl} /></div>}
                {!isQuestionPreview && <label className="save-voice-toggle"><input type="checkbox" checked={recordingConsent} onChange={(event) => setRecordingConsent(event.target.checked)} disabled={busy} /><span>Keep my voice recording for replay</span></label>}
              </div>
              {!isQuestionPreview && isRecording && <div id="practice-response" className="transcript-preview live-transcript" role="status" aria-live="polite"><span>Live transcript</span><p>{response.trim() || "Listening for your response…"}</p></div>}
              {!isQuestionPreview && !isRecording && !transcriptNeedsReview && response.trim() && <div id="practice-response" className="transcript-preview" role="status" aria-live="polite"><span>What Maya heard</span><p>{response}</p></div>}
              {!isQuestionPreview && recordedBlob && transcriptNeedsReview && <div className="transcript-preview"><label htmlFor="practice-response"><span>Your response</span></label><p id="response-recovery-help">Replay your recording above. You can try sending it again, or type the words you said.</p><textarea id="practice-response" aria-describedby="response-recovery-help" value={response} onChange={(event) => { updateResponse(event.target.value); browserTranscriptIncomplete.current = false; }} maxLength={4000} rows={3} disabled={busy || isPaused} /></div>}
              <div className="composer-footer">{recordedBlob && <>{transcriptNeedsReview && <button type="button" className="button button-quiet" onClick={() => void startRecording()} disabled={busy || isRecording || isPaused || microphoneStarting}>Record again</button>}<button type="submit" className="button button-gold" disabled={busy || isRecording || isPaused || preparationSeconds !== null || recordingFinalizing || submissionLock.current}>{busy ? "Sending…" : "Send Response"}</button></>}</div>
            </form>
          )}
          {error && <p className="form-error conversation-error" role="alert">{error}</p>}
          {recordingSaveError && <div className="recording-save-error" role="alert"><div><strong>Your answer was saved.</strong><p>{recordingSaveError} The local recording remains available on this page.</p></div><button type="button" className="button button-quiet" onClick={() => void retryPendingRecordings()} disabled={recordingUploadRetrying}>{recordingUploadRetrying ? "Saving…" : "Save recording again"}</button></div>}
        </section>
        )}
      </div>
    </main>
  );
}
