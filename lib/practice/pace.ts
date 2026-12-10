export const practicePaces = [
  { value: "slow", label: "Slow", preparationSeconds: 10 },
  { value: "medium", label: "Medium", preparationSeconds: 5 },
  { value: "fast", label: "Fast", preparationSeconds: 0 },
] as const;

export type PracticePace = (typeof practicePaces)[number]["value"];

export function normalizePracticePace(value: unknown): PracticePace {
  return practicePaces.find((pace) => pace.value === value)?.value ?? "slow";
}

export function preparationSecondsFor(value: unknown): number {
  const selected = normalizePracticePace(value);
  return practicePaces.find((pace) => pace.value === selected)!.preparationSeconds;
}

interface PreparationStepOptions {
  remainingSeconds: number;
  paused: boolean;
  onTick: (remainingSeconds: number) => void;
  onReady: () => void;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
}

/** Schedule one countdown step. Call again after a tick or a pause/resume state change. */
export function schedulePreparationStep(options: PreparationStepOptions): () => void {
  let active = true;
  if (options.paused) return () => { active = false; };
  if (options.remainingSeconds <= 0) {
    options.onReady();
    return () => { active = false; };
  }
  const schedule = options.schedule ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const cancel = options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const timer = schedule(() => {
    if (!active) return;
    active = false;
    options.onTick(Math.max(0, options.remainingSeconds - 1));
  }, 1000);
  return () => { active = false; cancel(timer); };
}
