import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";
import { formatPortfolioAmount, type PortfolioHistoryPoint } from "../../packages/contracts/portfolio";
import "./portfolio-history.css";

const ranges = [
  { id: "1m", label: "1M", months: 1 },
  { id: "3m", label: "3M", months: 3 },
  { id: "all", label: "All", months: 0 },
] as const;
type Range = typeof ranges[number];

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const compactAmount = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const dateFor = (date: string) => new Date(date + "T00:00:00Z");

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function historyFor(history: PortfolioHistoryPoint[], range: Range) {
  const latest = history.at(-1);
  if (!latest || range.months === 0) return history;
  const end = dateFor(latest.date);
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - range.months, 1));
  const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(end.getUTCDate(), days));
  return history.filter(({ date }) => dateFor(date) >= start);
}

type PlotPoint = {
  date: string;
  time: number;
  totalCents: number;
  x: number;
  y: number;
  t: number; // normalized [0..1]
};

type CubicSegment = {
  x1: number;
  y1: number;
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
  x2: number;
  y2: number;
};

/** Precomputes monotone-clamped cubic Bezier segments once so the curve NEVER wiggles during playback. */
function buildSmoothSegments(pts: Array<{ x: number; y: number }>): { path: string; segments: CubicSegment[] } {
  if (pts.length === 0) return { path: "", segments: [] };
  if (pts.length === 1) return { path: `M ${pts[0]!.x.toFixed(2)} ${pts[0]!.y.toFixed(2)}`, segments: [] };
  let d = `M ${pts[0]!.x.toFixed(2)} ${pts[0]!.y.toFixed(2)}`;
  const segments: CubicSegment[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const c1y = Math.max(minY, Math.min(maxY, cp1y));
    const c2y = Math.max(minY, Math.min(maxY, cp2y));
    segments.push({ x1: p1.x, y1: p1.y, cp1x, cp1y: c1y, cp2x, cp2y: c2y, x2: p2.x, y2: p2.y });
    d += ` C ${cp1x.toFixed(2)} ${c1y.toFixed(2)}, ${cp2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return { path: d, segments };
}

/** Evaluates Y on a precomputed cubic Bezier segment at a given X via fast binary search on u in [0..1]. */
function sampleSegmentYAtX(seg: CubicSegment, targetX: number): number {
  const evalX = (u: number) => {
    const m = 1 - u;
    return m * m * m * seg.x1 + 3 * m * m * u * seg.cp1x + 3 * m * u * u * seg.cp2x + u * u * u * seg.x2;
  };
  const evalY = (u: number) => {
    const m = 1 - u;
    return m * m * m * seg.y1 + 3 * m * m * u * seg.cp1y + 3 * m * u * u * seg.cp2y + u * u * u * seg.y2;
  };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) * 0.5;
    if (evalX(mid) < targetX) lo = mid;
    else hi = mid;
  }
  return evalY((lo + hi) * 0.5);
}

export function PortfolioHistory({
  history,
  overview = false,
  embedded = false,
  autoPlay = true,
  title,
}: {
  history: PortfolioHistoryPoint[];
  overview?: boolean;
  embedded?: boolean;
  autoPlay?: boolean;
  title?: string;
}) {
  const gradId = useId().replace(/:/g, "");
  const [range, setRange] = useState<Range>(ranges[2]);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const reduced = prefersReducedMotion();
  const [progress, setProgress] = useState<number>(() => (autoPlay && !reduced ? 0 : 1));
  const [playing, setPlaying] = useState<boolean>(() => autoPlay && !reduced);

  const rafRef = useRef<number>(0);
  const lastTsRef = useRef<number | null>(null);
  const progressRef = useRef<number>(progress);
  progressRef.current = progress;

  const points = useMemo(() => {
    const selected = historyFor(history, overview ? ranges[2] : range);
    return selected.length < 2 ? history : selected;
  }, [history, overview, range]);

  const selectRange = (nextRange: Range) => {
    setRange(nextRange);
    if (!reduced) {
      setProgress(0);
      progressRef.current = 0;
      lastTsRef.current = null;
      setPlaying(true);
    } else {
      setProgress(1);
      setPlaying(false);
    }
  };

  useEffect(() => {
    if (!playing || points.length < 2) return;
    lastTsRef.current = null;
    const durationMs = speed === 2 ? 1400 : 2800;

    const tick = (ts: number) => {
      if (lastTsRef.current === null) lastTsRef.current = ts;
      const dt = Math.min(64, ts - lastTsRef.current);
      lastTsRef.current = ts;
      const next = Math.min(1, progressRef.current + dt / durationMs);
      progressRef.current = next;
      setProgress(next);
      if (next < 1) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        setPlaying(false);
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, [playing, speed, points.length]);

  const handleTogglePlay = useCallback(() => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (progressRef.current >= 0.995) {
      progressRef.current = 0;
      setProgress(0);
    }
    lastTsRef.current = null;
    setPlaying(true);
  }, [playing]);

  const handleScrub = useCallback((value: number) => {
    setPlaying(false);
    const next = Math.max(0, Math.min(1, value / 1000));
    progressRef.current = next;
    setProgress(next);
  }, []);

  const vbWidth = overview ? 460 : 620;
  const vbHeight = overview ? 138 : 210;
  const padLeft = overview ? 12 : 56;
  const padRight = overview ? 14 : 20;
  const padTop = overview ? 14 : 18;
  const padBottom = overview ? 24 : 32;

  const geometry = useMemo(() => {
    if (points.length < 2) return null;
    const vals = points.map((p) => p.totalCents);
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    const spread = Math.max(100_00, maxVal - minVal);
    const lower = Math.max(0, Math.floor((minVal - spread * 0.14) / 100_00) * 100_00);
    const upper = Math.ceil((maxVal + spread * 0.14) / 100_00) * 100_00;
    const safeSpanY = Math.max(100_00, upper - lower);

    const firstTime = dateFor(points[0]!.date).getTime();
    const lastTime = dateFor(points[points.length - 1]!.date).getTime();
    const timeSpan = Math.max(1, lastTime - firstTime);

    const xForTime = (time: number) => padLeft + ((time - firstTime) / timeSpan) * (vbWidth - padLeft - padRight);
    const yForCents = (cents: number) => vbHeight - padBottom - ((cents - lower) / safeSpanY) * (vbHeight - padTop - padBottom);

    const plot: PlotPoint[] = points.map((p) => {
      const time = dateFor(p.date).getTime();
      const t = (time - firstTime) / timeSpan;
      return {
        date: p.date,
        time,
        totalCents: p.totalCents,
        x: xForTime(time),
        y: yForCents(p.totalCents),
        t,
      };
    });

    const { path: fullPath, segments } = buildSmoothSegments(plot);
    const baselineY = vbHeight - padBottom;
    const fullAreaPath = `${fullPath} L ${plot[plot.length - 1]!.x.toFixed(2)} ${baselineY.toFixed(2)} L ${plot[0]!.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;

    const ticks = [lower, (lower + upper) / 2, upper].map((v) => ({
      value: v,
      y: yForCents(v),
      label: compactAmount.format(v / 100),
    }));

    return { plot, fullPath, fullAreaPath, segments, ticks, firstTime, lastTime, timeSpan, lower, upper, baselineY, yForCents, xForTime };
  }, [points, vbWidth, vbHeight, padLeft, padRight, padTop, padBottom]);

  // Leading edge rides directly on the precomputed curve (zero spline recalculation, zero flutter)
  const frame = useMemo(() => {
    if (!geometry) return null;
    const { plot, segments, firstTime, timeSpan, xForTime, baselineY } = geometry;
    const clamped = Math.max(0, Math.min(1, progress));
    const currentTime = firstTime + clamped * timeSpan;

    let segIdx = 0;
    for (let i = 0; i < plot.length - 1; i++) {
      if (currentTime >= plot[i]!.time) segIdx = i;
    }
    const a = plot[segIdx]!;
    const b = plot[Math.min(plot.length - 1, segIdx + 1)]!;
    const segSpan = Math.max(1, b.time - a.time);
    const localT = Math.max(0, Math.min(1, (currentTime - a.time) / segSpan));
    const rawCents = a.totalCents + (b.totalCents - a.totalCents) * localT;
    const allWholeDollars = plot.every((p) => p.totalCents % 100 === 0);
    const currentCents = allWholeDollars ? Math.round(rawCents / 100) * 100 : Math.round(rawCents);
    const currentX = xForTime(currentTime);
    const seg = segments[segIdx];
    const currentY = seg ? sampleSegmentYAtX(seg, currentX) : a.y;

    const startCents = plot[0]!.totalCents;
    const deltaCents = currentCents - startCents;
    const deltaPct = startCents > 0 ? (deltaCents / startCents) * 100 : 0;
    const currentDateObj = new Date(currentTime);

    return {
      currentTime,
      currentDateObj,
      currentCents,
      currentX,
      currentY,
      deltaCents,
      deltaPct,
      baselineY,
    };
  }, [geometry, progress]);

  const start = points[0];
  const end = points.at(-1);
  const finished = progress >= 0.995;
  const isPositive = (frame?.deltaCents ?? 0) >= 0;

  const containerClass = embedded
    ? "portfolio-history portfolio-growth-embedded"
    : overview
      ? "portfolio-history overview-trend portfolio-growth-card"
      : "content-card portfolio-history portfolio-growth-card";

  return (
    <section className={containerClass} aria-label="Portfolio growth over time">
      <header className="workspace-card-heading portfolio-growth-head">
        <div className="portfolio-growth-title-group">
          {overview || embedded ? <h4>{title ?? "Portfolio growth over time"}</h4> : <h3>{title ?? "Portfolio growth over time"}</h3>}
        </div>
        <div className="portfolio-growth-head-actions">
          {!overview && !embedded && history.length >= 2 && (
            <div className="history-ranges" role="group" aria-label="Portfolio date range">
              {ranges.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={range === option}
                  onClick={() => selectRange(option)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className={"growth-play-btn" + (playing ? " is-playing" : "")}
            aria-label={playing ? "Pause portfolio growth animation" : finished ? "Replay portfolio growth animation" : "Play portfolio growth animation"}
            onClick={handleTogglePlay}
          >
            {playing ? (
              <>
                <Pause size={12} aria-hidden="true" /> Pause
              </>
            ) : finished ? (
              <>
                <RotateCcw size={12} aria-hidden="true" /> Replay
              </>
            ) : (
              <>
                <Play size={12} fill="currentColor" aria-hidden="true" /> Play
              </>
            )}
          </button>
        </div>
      </header>

      {start && end && geometry && frame ? (
        <>
          <div className="growth-ticker-bar" aria-live="off">
            <div className="growth-ticker-value">
              <strong className="growth-live-amount">{formatPortfolioAmount(frame.currentCents)}</strong>
              <span className={"growth-delta-pill " + (isPositive ? "is-up" : "is-down")}>
                {isPositive ? <TrendingUp size={11} aria-hidden="true" /> : <TrendingDown size={11} aria-hidden="true" />}
                <span>
                  {isPositive ? "+" : "-"}
                  {formatPortfolioAmount(Math.abs(frame.deltaCents))} ({isPositive ? "+" : ""}
                  {frame.deltaPct.toFixed(1)}%)
                </span>
              </span>
              <span className="growth-live-date">{fullDate.format(frame.currentDateObj)}</span>
            </div>
            <div className="growth-speed-wrap">
              <button
                type="button"
                className="growth-speed-btn"
                title="Toggle playback speed"
                onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
              >
                {speed}×
              </button>
            </div>
          </div>

          <div
            className="growth-svg-wrap"
            style={{ aspectRatio: `${vbWidth} / ${vbHeight}` }}
          >
            <svg
              className="growth-svg"
              viewBox={`0 0 ${vbWidth} ${vbHeight}`}
              role="img"
              aria-label={`Animated portfolio growth from ${formatPortfolioAmount(start.totalCents)} to ${formatPortfolioAmount(end.totalCents)}.`}
            >
              <defs>
                <linearGradient id={`growth-area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--teal-dark, #1e6f1d)" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="var(--teal-dark, #1e6f1d)" stopOpacity="0.01" />
                </linearGradient>
                <clipPath id={`growth-clip-${gradId}`}>
                  <rect x={0} y={0} width={Math.max(0, frame.currentX)} height={vbHeight} />
                </clipPath>
              </defs>

              {/* Horizontal reference gridlines */}
              {geometry.ticks.map((tick) => (
                <g key={tick.value}>
                  <line
                    x1={padLeft}
                    y1={tick.y}
                    x2={vbWidth - padRight}
                    y2={tick.y}
                    className="growth-grid-line"
                  />
                  {!overview && (
                    <text x={padLeft - 8} y={tick.y + 3.5} textAnchor="end" className="growth-axis-label">
                      {tick.label}
                    </text>
                  )}
                </g>
              ))}

              {/* Subtle ghost full-trajectory preview track */}
              <path d={geometry.fullPath} className="growth-ghost-path" />

              {/* Stationary precomputed curve & gradient clipped smoothly at currentX */}
              <g clipPath={`url(#growth-clip-${gradId})`}>
                <path d={geometry.fullAreaPath} fill={`url(#growth-area-${gradId})`} />
                <path d={geometry.fullPath} className="growth-active-path" />
              </g>

              {/* Vertical guide hairline at the live leading edge */}
              <line
                x1={frame.currentX}
                y1={padTop}
                x2={frame.currentX}
                y2={frame.baselineY}
                className="growth-cursor-line"
              />

              {/* Milestone dots revealed as the timeline passes them */}
              {geometry.plot.map((pt, idx) => {
                const reached = frame.currentTime >= pt.time - 1000;
                const isFirstOrLast = idx === 0 || idx === geometry.plot.length - 1;
                const showLabel = !overview ? (isFirstOrLast || idx % 2 === 0) : isFirstOrLast;
                return (
                  <g key={pt.date}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={overview ? 2.8 : 3.4}
                      className={"growth-milestone-dot" + (reached ? " is-reached" : "")}
                    >
                      <title>{`${shortDate.format(dateFor(pt.date))}: ${formatPortfolioAmount(pt.totalCents)}`}</title>
                    </circle>
                    {showLabel && (
                      <text
                        x={pt.x}
                        y={vbHeight - 6}
                        textAnchor={idx === 0 ? "start" : idx === geometry.plot.length - 1 ? "end" : "middle"}
                        className="growth-axis-label"
                      >
                        {shortDate.format(dateFor(pt.date))}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* GPU-composited leading beacon dot */}
              <circle
                cx={frame.currentX}
                cy={frame.currentY}
                r="7.5"
                className={"growth-beacon-halo" + (playing ? " is-playing" : "")}
              />
              <circle
                cx={frame.currentX}
                cy={frame.currentY}
                r="4.6"
                className="growth-beacon-dot"
              />
            </svg>
          </div>

          {/* Interactive Timeline Scrubber */}
          <div className="growth-scrubber-row">
            <span className="growth-scrub-edge">{shortDate.format(dateFor(start.date))}</span>
            <input
              type="range"
              className="growth-scrubber"
              min={0}
              max={1000}
              step={2}
              value={Math.round(progress * 1000)}
              aria-label="Scrub portfolio growth timeline"
              onChange={(e) => handleScrub(Number(e.target.value))}
            />
            <span className="growth-scrub-edge">{shortDate.format(dateFor(end.date))}</span>
          </div>

          {!embedded && (
            <details className="inline-details portfolio-history-values">
              <summary>View portfolio values</summary>
              <ul>
                {points.map(({ date, totalCents }) => (
                  <li key={date}>
                    <time dateTime={date}>{shortDate.format(dateFor(date))}</time>
                    <strong>{formatPortfolioAmount(totalCents)}</strong>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <p className="portfolio-history-caption">There are fewer than two recorded values for this period.</p>
      )}
    </section>
  );
}
