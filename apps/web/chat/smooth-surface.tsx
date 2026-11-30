import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const LANDING_SELECTOR =
  ".content-card, .dyn-canvas, .invoked-agent-card, .nba-companion-card, .chat-gov-edit-card, .continuity-card";

/**
 * Smoothly interpolates container height via `ResizeObserver` while a live reply
 * transitions from Blueprint placeholder → intro text → verified UI cards, then
 * releases back to `height: auto` after settling so popovers/focus rings never clip.
 */
export function SmoothResizeFrame({
  live,
  className,
  children,
}: {
  live: boolean;
  className?: string;
  children: ReactNode;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [gliding, setGliding] = useState(false);
  const settleTimer = useRef<number | null>(null);
  const lastHeight = useRef<number>(0);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el || !live || prefersReducedMotion() || typeof ResizeObserver === "undefined") {
      setHeight(null);
      setGliding(false);
      return;
    }

    const measure = () => {
      const next = Math.ceil(el.offsetHeight);
      if (next <= 0 || next === lastHeight.current) return;
      const hadPrev = lastHeight.current > 0;
      lastHeight.current = next;
      if (hadPrev) {
        setGliding(true);
        setHeight(next);
        if (settleTimer.current) window.clearTimeout(settleTimer.current);
        settleTimer.current = window.setTimeout(() => {
          setGliding(false);
          setHeight(null);
        }, 380);
      }
    };

    lastHeight.current = Math.ceil(el.offsetHeight);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (settleTimer.current) window.clearTimeout(settleTimer.current);
    };
  }, [live]);

  return (
    <div
      className={"cep-smooth-resize" + (gliding ? " is-gliding" : "") + (className ? ` ${className}` : "")}
      style={gliding && height !== null ? { height: `${height}px` } : undefined}
    >
      <div ref={innerRef} className="cep-smooth-resize-inner">
        {children}
      </div>
    </div>
  );
}

/**
 * Watches a live surface host with `MutationObserver` and stamps `data-surface-land=""`
 * on newly mounted real cards for ~950ms so CSS runs a smooth GPU-composited
 * scan-line clip-path wipe + soft blur resolve (never fires on historical reloads).
 */
export function SmoothSurfaceHost({
  live,
  className,
  children,
}: {
  live: boolean;
  className?: string;
  children: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !live || prefersReducedMotion()) return;

    const timers: number[] = [];
    const seen = new WeakSet<Element>();

    const stamp = (el: Element, staggerIdx: number) => {
      if (seen.has(el) || el.classList.contains("reply-blueprint")) return;
      seen.add(el);
      const htmlEl = el as HTMLElement;
      htmlEl.style.setProperty("--land-index", String(Math.min(staggerIdx, 4)));
      htmlEl.setAttribute("data-surface-land", "");
      const t = window.setTimeout(() => {
        htmlEl.removeAttribute("data-surface-land");
      }, 960 + Math.min(staggerIdx, 4) * 70);
      timers.push(t);
    };

    const scanContainer = (root: ParentNode) => {
      const cards = root.querySelectorAll(LANDING_SELECTOR);
      cards.forEach((card, idx) => stamp(card, idx));
    };

    // Stamp initial live cards immediately on mount
    scanContainer(host);

    if (typeof MutationObserver === "undefined") {
      return () => {
        timers.forEach((t) => window.clearTimeout(t));
      };
    }

    const mo = new MutationObserver((mutations) => {
      let idx = 0;
      for (const m of mutations) {
        m.addedNodes.forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          const el = node as Element;
          if (el.matches(LANDING_SELECTOR)) {
            stamp(el, idx++);
          } else {
            el.querySelectorAll(LANDING_SELECTOR).forEach((child) => stamp(child, idx++));
          }
        });
      }
    });

    mo.observe(host, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [live]);

  return (
    <div
      ref={hostRef}
      className={"cep-surface-host" + (live ? " is-live-surface" : "") + (className ? ` ${className}` : "")}
    >
      {children}
    </div>
  );
}

/**
 * Pre-sized Blueprint placeholder with a subtle dot field and marching-ant SVG outline
 * traced smoothly via CSS Houdini `@property --cep-trace`, reserving card geometry
 * before verified widgets land so layout never jumps.
 */
export function ReplyBlueprint() {
  return (
    <div className="reply-skeleton reply-blueprint" aria-hidden="true">
      <svg className="blueprint-outline" preserveAspectRatio="none" aria-hidden="true">
        <rect x="1" y="1" width="calc(100% - 2px)" height="calc(100% - 2px)" rx="13" ry="13" />
      </svg>
      <div className="blueprint-inner">
        <span className="skeleton-title" />
        <span className="skeleton-value" />
        <div className="blueprint-kpi-row">
          <div className="blueprint-slot" />
          <div className="blueprint-slot" />
          <div className="blueprint-slot" />
        </div>
        <div className="skeleton-detail">
          <span />
          <span />
        </div>
      </div>
    </div>
  );
}
