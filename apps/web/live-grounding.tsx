import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import type { Progress } from "../../packages/contracts/api";
import { RichText } from "./markdown";
import "./immersive-ux.css";

const pillCopy: Record<Progress, { done: string; active: string }> = {
  accepted: { done: "Request received", active: "Preparing request…" },
  planning: { done: "Plan ready", active: "Planning steps…" },
  catalog: { done: "Catalog loaded", active: "Checking topics…" },
  routing: { done: "Topic matched", active: "Matching topic…" },
  glossary: { done: "Rules loaded", active: "Loading rules…" },
  eligibility: { done: "Eligibility checked", active: "Checking eligibility…" },
  retirementAccounts: { done: "Accounts synced", active: "Syncing retirement accounts…" },
  portfolio: { done: "Portfolio synced", active: "Syncing portfolio…" },
  goal: { done: "Goal verified", active: "Verifying home goal…" },
  composition: { done: "Surface compiled", active: "Composing verified card…" },
  verifying: { done: "Policy verified", active: "Verifying policy & schemas…" },
  workflow: { done: "Workflow ready", active: "Running sfield workflow…" },
};

/**
 * Replaces generic loading spinners with live sfield grounding pills
 * (✓ Topic matched, ✓ Portfolio synced, ✓ Eligibility checked, ✓ Policy verified).
 */
export function LiveGroundingBar({
  steps,
  working,
  hasPreview,
}: {
  steps: Progress[];
  working: boolean;
  hasPreview?: boolean;
}) {
  const uniqueSteps = steps.filter((step, idx) => steps.indexOf(step) === idx);
  if (!uniqueSteps.length) return null;

  return (
    <div className={"live-grounding-bar" + (working ? " is-working" : " is-done")} role="status" aria-live="polite">
      <div className="live-grounding-pills">
        {uniqueSteps.map((step, idx) => {
          const isCurrent = working && idx === uniqueSteps.length - 1;
          const copy = pillCopy[step] ?? { done: step, active: `${step}…` };
          return (
            <span key={step} className={"grounding-pill" + (isCurrent ? " is-active" : " is-complete")}>
              {isCurrent ? (
                <Loader2 size={11} className="is-spinning" aria-hidden="true" />
              ) : (
                <CheckCircle2 size={11} aria-hidden="true" />
              )}
              <span>{isCurrent ? copy.active : copy.done}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Streams live assistant intro text with rAF-gated soft word-pair reveals (opacity + subtle blur)
 * so replies melt onto the canvas smoothly, then settles into full RichText Markdown.
 * Historical turns and reduced-motion sessions render instantaneously.
 */
export function StreamingRichText({
  text,
  live,
  className,
  onStreamComplete,
}: {
  text: string;
  live: boolean;
  className?: string;
  onStreamComplete?: () => void;
}) {
  const reduced =
    typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const shouldStream = live && !reduced && text.length > 18;
  const words = useMemo(() => text.split(/(\s+)/), [text]);
  const [revealedWords, setRevealedWords] = useState(() => (shouldStream ? 0 : words.length));
  const notifiedRef = useRef(false);
  const completeCallbackRef = useRef(onStreamComplete);
  completeCallbackRef.current = onStreamComplete;

  useEffect(() => {
    if (!shouldStream) {
      setRevealedWords(words.length);
      if (!notifiedRef.current) {
        notifiedRef.current = true;
        completeCallbackRef.current?.();
      }
      return;
    }

    const total = words.length;
    const stepSize = total > 80 ? 6 : 4; // 2–3 words (plus whitespace tokens) per tick
    let timer = 0;
    const raf = window.requestAnimationFrame(() => {
      setRevealedWords(Math.min(total, stepSize));
      timer = window.setInterval(() => {
        setRevealedWords((curr) => {
          const next = Math.min(total, curr + stepSize);
          if (next >= total) {
            window.clearInterval(timer);
          }
          return next;
        });
      }, 28);
    });

    return () => {
      window.cancelAnimationFrame(raf);
      if (timer) window.clearInterval(timer);
    };
  }, [shouldStream, words.length]);

  useEffect(() => {
    if (revealedWords >= words.length && !notifiedRef.current) {
      notifiedRef.current = true;
      completeCallbackRef.current?.();
    }
  }, [revealedWords, words.length]);

  const stillStreaming = shouldStream && revealedWords < words.length;

  if (!stillStreaming) {
    return (
      <div className="streaming-text-wrap">
        <RichText text={text} className={className} />
      </div>
    );
  }

  return (
    <div className="streaming-text-wrap is-streaming">
      <p className={className ?? "assistant-reply-text"}>
        {words.slice(0, revealedWords).map((token, idx) => (
          <span key={idx} className="cep-stream-word">
            {token}
          </span>
        ))}
      </p>
    </div>
  );
}
