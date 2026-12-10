"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { TEMPORARY_PRODUCT_NAME } from "../lib/brand";
import { platformIntroductionScript } from "../lib/content/platform-introduction";

export default function LandingPage() {
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const tutorialButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!tutorialOpen) return;
    const returnFocus = tutorialButtonRef.current;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTutorialOpen(false);
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], audio[controls], summary, [tabindex]:not([tabindex="-1"])'
      ) ?? []).filter(element => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };

    window.addEventListener("keydown", onKeyDown);
    closeButtonRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      returnFocus?.focus();
    };
  }, [tutorialOpen]);

  return (
    <main className="landing-page studio-landing">
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-copy">
          <p className="landing-kicker">{TEMPORARY_PRODUCT_NAME}</p>
          <h1 id="landing-title"><span>Go beyond hello.</span><span>Speak with confidence.</span></h1>
          <p className="landing-intro">
            Practice a language with Maya, your AI conversation partner. Replay your conversation
            and download feedback for your next practice.
          </p>

          <div className="landing-actions" aria-label="Get started">
            <Link className="landing-primary-action" href="/practice">Begin My Practice</Link>
            <button ref={tutorialButtonRef} className="landing-secondary-action" type="button" onClick={() => setTutorialOpen(true)}>
              <span aria-hidden="true">▶</span> How it works
            </button>
          </div>
          <p className="landing-inspiration">
            Inspired by <Link href="/about#about-inspiration-title">Ken Valvur&apos;s story</Link>.
            {" "}Built for the possibilities a new language can open.
          </p>
        </div>
        <div className="landing-photo" role="img" aria-label="Two people having a conversation">
          <div className="landing-background-visual" aria-hidden="true" />
        </div>
      </section>

      {tutorialOpen && (
        <div className="tutorial-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.currentTarget === event.target) setTutorialOpen(false);
        }}>
          <section ref={dialogRef} className="tutorial-dialog" role="dialog" aria-modal="true" aria-labelledby="tutorial-title">
            <button ref={closeButtonRef} className="tutorial-close" type="button" aria-label="Close explanation" onClick={() => setTutorialOpen(false)}>×</button>
            <p className="tutorial-kicker">How it works</p>
            <h2 id="tutorial-title">How the studio works</h2>
            <p>Listen to the short introduction, then begin when you are ready.</p>
            <div className="tutorial-media-slot">
              <audio controls preload="metadata" src="/audio/platform-introduction.mp3?v=20261210-pace">
                Your browser does not support audio playback.
              </audio>
            </div>
            <details>
              <summary>Read the explanation</summary>
              {platformIntroductionScript.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
            </details>
          </section>
        </div>
      )}
    </main>
  );
}
