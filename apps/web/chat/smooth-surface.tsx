import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const LANDING_SELECTOR =
  ".content-card, .dyn-canvas, .dyn-canvas-node, .invoked-agent-card, .nba-companion-card, .chat-gov-edit-card, .continuity-card";

/**
 * Progressively reveals items 1 → total during live replies (115ms cadence) so
 * multi-section cards paint top-to-bottom like streaming A2UI while `SmoothResizeFrame`
 * glides the container taller for each landing section. Instant for historical turns.
 */
export function useProgressiveCount(total: number, live: boolean, stepMs = 115): number {
  const active = live && total > 1 && !prefersReducedMotion();
  const [count, setCount] = useState(() => (active ? 1 : total));

  useEffect(() => {
    if (!active) {
      setCount(total);
      return;
    }
    setCount((prev) => Math.min(Math.max(1, prev), total));
    const timer = window.setInterval(() => {
      setCount((curr) => {
        if (curr >= total) {
          window.clearInterval(timer);
          return total;
        }
        return curr + 1;
      });
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [active, total, stepMs]);

  return active ? Math.min(count, total) : total;
}

/**
 * Continuously holds an explicit numeric pixel `height` via `ResizeObserver` while a live
 * reply is streaming/painting so CSS ALWAYS interpolates `number → number` (never `auto → number`,
 * which browsers snap instantaneously). Releases back to `height: auto` once settled.
 */
export function SmoothResizeFrame({
  live,
  settled = false,
  className,
  children,
}: {
  live: boolean;
  settled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [released, setReleased] = useState(false);
  const releaseTimer = useRef<number | null>(null);
  const active = live && !released && !prefersReducedMotion();

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el || !active || typeof ResizeObserver === "undefined") {
      setHeight(null);
      setLocked(false);
      return;
    }

    const scheduleRelease = () => {
      if (!settled) return;
      if (releaseTimer.current) window.clearTimeout(releaseTimer.current);
      releaseTimer.current = window.setTimeout(() => {
        setLocked(false);
        setHeight(null);
        setReleased(true);
      }, 650);
    };

    const sync = () => {
      const next = Math.ceil(el.offsetHeight);
      if (next <= 0) return;
      setLocked(true);
      setHeight(next);
      scheduleRelease();
    };

    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (releaseTimer.current) window.clearTimeout(releaseTimer.current);
    };
  }, [active, settled]);

  return (
    <div
      className={"cep-smooth-resize" + (locked ? " is-gliding" : "") + (className ? ` ${className}` : "")}
      style={locked && height !== null ? { height: `${height}px` } : undefined}
    >
      <div ref={innerRef} className="cep-smooth-resize-inner">
        {children}
      </div>
    </div>
  );
}

/**
 * Watches a live surface host with `MutationObserver` and stamps `data-surface-land=""`
 * on newly mounted real cards & progressive sections for ~960ms so CSS runs a smooth
 * top-to-bottom clip-path curtain wipe + soft blur resolve (never fires on historical reloads).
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
      }, 960 + Math.min(staggerIdx, 4) * 65);
      timers.push(t);
    };

    const scanContainer = (root: ParentNode) => {
      root.querySelectorAll(LANDING_SELECTOR).forEach((card, idx) => stamp(card, idx));
    };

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
export function ReplyBlueprint({ compact = false }: { compact?: boolean }) {
  return (
    <div className={"reply-skeleton reply-blueprint" + (compact ? " is-compact" : "")} aria-hidden="true">
      <svg className="blueprint-outline" preserveAspectRatio="none" aria-hidden="true">
        <rect x="1" y="1" width="calc(100% - 2px)" height="calc(100% - 2px)" rx="13" ry="13" />
      </svg>
      <div className="blueprint-inner">
        <span className="skeleton-title" />
        {!compact && <span className="skeleton-value" />}
        <div className="blueprint-kpi-row">
          <div className="blueprint-slot" />
          <div className="blueprint-slot" />
          <div className="blueprint-slot" />
        </div>
        {!compact && (
          <div className="skeleton-detail">
            <span />
            <span />
          </div>
        )}
      </div>
    </div>
  );
}
