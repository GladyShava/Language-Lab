type MayaState = "ready" | "speaking" | "listening" | "thinking" | "paused";

interface MayaPresenceProps {
  state?: MayaState;
}

/** Decorative identity only. The surrounding interface supplies Maya's name and status. */
export function MayaPresence({ state = "ready" }: MayaPresenceProps) {
  return (
    <span className={`maya-presence maya-presence--${state}`} aria-hidden="true">
      <svg viewBox="0 0 64 64" fill="none" focusable="false">
        <path d="M37 13H26c-9 0-15 6-15 14v15l9-5h9c8 0 14-5 14-12" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M27 51h11c9 0 15-6 15-14V22l-9 5h-9c-8 0-14 5-14 12" stroke="var(--twilight)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="45" cy="16" r="5" fill="var(--gold)" />
      </svg>
      <span className="maya-presence-signal"><i /><i /><i /></span>
    </span>
  );
}
