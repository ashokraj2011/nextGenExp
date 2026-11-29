import { createContext, useContext, useEffect, useState, type CSSProperties } from "react";

/** Buffer between final text token and card hydration (`--motion-handoff-pause`). */
export const MOTION_HANDOFF_PAUSE_MS = 150;
/** Cap stagger offset at 5 visible items (`5 * 60ms = 300ms`). */
export const MOTION_STAGGER_MAX_INDEX = 5;

export type LiveCardHandoffState = {
  /** True only for replies that arrived live during this session (never historical reloads). */
  live: boolean;
  /** True once preceding streaming text has finished (or there is no streaming text). */
  textDone: boolean;
  /** Called by StreamingRichText as soon as the final text token is displayed. */
  notifyTextDone: () => void;
};

export const LiveCardHandoffContext = createContext<LiveCardHandoffState>({
  live: false,
  textDone: true,
  notifyTextDone: () => undefined,
});

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Orchestrates the conversational stream-to-card handoff lifecycle:
 * 1. Historical turns or reduced-motion sessions mount and show immediately (zero lag).
 * 2. Live turns hold for `--motion-handoff-pause` (150ms) after text streaming finishes.
 * 3. Mounts the card in its initial hidden state (`opacity: 0; translateY(14px) scale(0.975)`),
 *    then executes a double `requestAnimationFrame` before applying `.is-visible` so the
 *    browser paints the initial frame cleanly before compositing the entrance transition.
 */
export function useCardEntrance(extraDelayMs = 0): {
  mounted: boolean;
  visible: boolean;
  liveMotion: boolean;
} {
  const { live, textDone } = useContext(LiveCardHandoffContext);
  const reduced = prefersReducedMotion();
  const liveMotion = live && !reduced;

  const [mounted, setMounted] = useState(() => !liveMotion);
  const [visible, setVisible] = useState(() => !liveMotion);

  useEffect(() => {
    if (!liveMotion) {
      setMounted(true);
      setVisible(true);
      return;
    }
    if (!textDone) return;

    let raf1 = 0;
    let raf2 = 0;
    const pauseTimer = window.setTimeout(() => {
      setMounted(true);
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
    }, MOTION_HANDOFF_PAUSE_MS + extraDelayMs);

    return () => {
      window.clearTimeout(pauseTimer);
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [liveMotion, textDone, extraDelayMs]);

  return { mounted, visible, liveMotion };
}

/**
 * Returns CSS custom property `--index` for staggered item entrance
 * (`transition-delay: calc(var(--index) * 60ms)`), capped at 5 items (300ms max).
 */
export function staggerIndexStyle(index: number): CSSProperties {
  return { "--index": Math.min(Math.max(0, index), MOTION_STAGGER_MAX_INDEX) } as CSSProperties;
}
