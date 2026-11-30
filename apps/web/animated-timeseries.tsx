import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";
import type { AnimatedTimeseriesNode } from "../../packages/contracts/dynamic-canvas";
import "./animated-timeseries.css";

const SERIES_PALETTE = [
  "var(--teal-dark, #1e6f1d)",
  "#2563eb",
  "#d97706",
];

const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usdCompact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const numFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const numCompact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function formatValue(val: number, unit: AnimatedTimeseriesNode["unit"], compact = false): string {
  switch (unit) {
    case "usd":
      return compact ? usdCompact.format(val) : usdFmt.format(Math.round(val));
    case "percent":
      return `${val.toFixed(1)}%`;
    case "ms":
      return `${Math.round(val)}ms`;
    case "number":
    default:
      return compact ? numCompact.format(val) : numFmt.format(val);
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0]!.x.toFixed(2)} ${pts[0]!.y.toFixed(2)}`;
  let d = `M ${pts[0]!.x.toFixed(2)} ${pts[0]!.y.toFixed(2)}`;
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
    d += ` C ${cp1x.toFixed(2)} ${c1y.toFixed(2)}, ${cp2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

/**
 * Domain-agnostic 60fps playable multi-series time-series chart (`sphoton` / `DynamicCanvas`).
 * Supports 1–3 overlaid series (e.g. Actual vs Target / Latency vs SLO / ARR vs Quota),
 * Play/Pause/Replay, 1x/2x speed, timeline scrubbing, hover tooltips, and click-to-ask follow-ups.
 */
export function AnimatedTimeseriesChart({
  node,
  live = true,
  onFollowUp,
}: {
  node: AnimatedTimeseriesNode;
  live?: boolean;
  onFollowUp?: (prompt: string) => void;
}) {
  const gradId = useId().replace(/:/g, "");
  const primary = node.series[0];
  const pointCount = primary?.points.length ?? 0;
  const reduced = prefersReducedMotion();
  const shouldAutoPlay = (node.autoPlay ?? true) && live && !reduced && pointCount >= 2;

  const [progress, setProgress] = useState<number>(() => (shouldAutoPlay ? 0 : 1));
  const [playing, setPlaying] = useState<boolean>(() => shouldAutoPlay);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const rafRef = useRef<number>(0);
  const lastTsRef = useRef<number | null>(null);
  const progressRef = useRef<number>(progress);
  progressRef.current = progress;

  useEffect(() => {
    if (!playing || pointCount < 2) return;
    lastTsRef.current = null;
    const durationMs = speed === 2 ? 1350 : 2700;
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
  }, [playing, speed, pointCount]);

  const togglePlay = useCallback(() => {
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

  const scrub = useCallback((raw: number) => {
    setPlaying(false);
    const next = Math.max(0, Math.min(1, raw / 1000));
    progressRef.current = next;
    setProgress(next);
  }, []);

  const vbWidth = 640;
  const vbHeight = 224;
  const padLeft = 58;
  const padRight = 22;
  const padTop = 20;
  const padBottom = 34;

  const geometry = useMemo(() => {
    if (!primary || pointCount < 2) return null;
    const allVals: number[] = [];
    for (const s of node.series) {
      for (const p of s.points) allVals.push(p.value);
    }
    const minVal = Math.min(...allVals);
    const maxVal = Math.max(...allVals);
    const spread = Math.max(1, maxVal - minVal);
    const lower = minVal >= 0 ? Math.max(0, minVal - spread * 0.14) : minVal - spread * 0.14;
    const upper = maxVal + spread * 0.14;
    const spanY = Math.max(1e-6, upper - lower);
    const xForIndex = (idx: number, total: number) =>
      padLeft + (idx / Math.max(1, total - 1)) * (vbWidth - padLeft - padRight);
    const yForVal = (val: number) =>
      vbHeight - padBottom - ((val - lower) / spanY) * (vbHeight - padTop - padBottom);

    const plottedSeries = node.series.map((s, sIdx) => {
      const color = s.color && /^#[0-9a-fA-F]{3,8}$/.test(s.color)
        ? s.color
        : SERIES_PALETTE[sIdx % SERIES_PALETTE.length]!;
      const pts = s.points.map((p, idx) => ({
        ...p,
        idx,
        x: xForIndex(idx, s.points.length),
        y: yForVal(p.value),
      }));
      return {
        ...s,
        color,
        pts,
        fullPath: buildSmoothPath(pts),
      };
    });

    const ticks = [lower, (lower + upper) / 2, upper].map((v) => ({
      value: v,
      y: yForVal(v),
      label: formatValue(v, node.unit, true),
    }));

    return { plottedSeries, ticks, xForIndex, yForVal, baselineY: vbHeight - padBottom };
  }, [node.series, node.unit, primary, pointCount]);

  // Compute interpolated multi-series frame at current `progress`
  const frame = useMemo(() => {
    if (!geometry) return null;
    const clamped = Math.max(0, Math.min(1, progress));

    const seriesFrames = geometry.plottedSeries.map((s) => {
      const maxIdx = Math.max(1, s.pts.length - 1);
      const exactIdx = clamped * maxIdx;
      const i0 = Math.min(maxIdx, Math.floor(exactIdx));
      const i1 = Math.min(maxIdx, i0 + 1);
      const localT = exactIdx - i0;
      const a = s.pts[i0]!;
      const b = s.pts[i1]!;
      const curVal = a.value + (b.value - a.value) * localT;
      const curX = a.x + (b.x - a.x) * localT;
      const curY = geometry.yForVal(curVal);

      const activePts: Array<{ x: number; y: number }> = [];
      for (let k = 0; k <= i0; k++) activePts.push({ x: s.pts[k]!.x, y: s.pts[k]!.y });
      const last = activePts[activePts.length - 1];
      if (!last || Math.abs(last.x - curX) > 0.4) activePts.push({ x: curX, y: curY });

      const linePath = buildSmoothPath(activePts);
      const areaPath =
        activePts.length >= 2
          ? `${linePath} L ${curX.toFixed(2)} ${geometry.baselineY.toFixed(2)} L ${activePts[0]!.x.toFixed(2)} ${geometry.baselineY.toFixed(2)} Z`
          : "";

      return {
        id: s.id,
        label: s.label,
        color: s.color,
        dashed: Boolean(s.dashed),
        curVal,
        curX,
        curY,
        linePath,
        areaPath,
        startVal: s.pts[0]!.value,
        nearestLabel: s.pts[Math.round(exactIdx)]?.label ?? b.label,
        nearestIdx: Math.round(exactIdx),
      };
    });

    const lead = seriesFrames[0]!;
    const delta = lead.curVal - lead.startVal;
    const deltaPct = Math.abs(lead.startVal) > 1e-6 ? (delta / Math.abs(lead.startVal)) * 100 : 0;

    return { seriesFrames, lead, delta, deltaPct };
  }, [geometry, progress]);

  if (!geometry || !frame || !primary) return null;

  const finished = progress >= 0.995;
  const isUp = frame.delta >= 0;
  const inspectedIdx = hoverIdx !== null ? Math.min(pointCount - 1, Math.max(0, hoverIdx)) : null;
  const inspectedPoint = inspectedIdx !== null ? geometry.plottedSeries[0]!.pts[inspectedIdx] : null;
  const inspectedSeriesVals =
    inspectedIdx !== null
      ? geometry.plottedSeries.map((s) => ({
          id: s.id,
          label: s.label,
          color: s.color,
          point: s.pts[Math.min(s.pts.length - 1, inspectedIdx)]!,
        }))
      : null;

  const askAboutPoint = (idx: number) => {
    if (!onFollowUp) return;
    const pts = geometry.plottedSeries.map((s) => {
      const p = s.pts[Math.min(s.pts.length - 1, idx)]!;
      return `${s.label}: ${formatValue(p.value, node.unit)}`;
    });
    const lbl = geometry.plottedSeries[0]!.pts[idx]?.label ?? `point ${idx + 1}`;
    onFollowUp(`Explain what happened at ${lbl} in "${node.title}" (${pts.join(" vs ")}).`);
  };

  return (
    <section className="ats-card" aria-label={node.title}>
      <header className="ats-head">
        <div className="ats-title-group">
          <h4>{node.title}</h4>
          <span className={"ats-delta-pill " + (isUp ? "is-up" : "is-down")}>
            {isUp ? <TrendingUp size={12} aria-hidden="true" /> : <TrendingDown size={12} aria-hidden="true" />}
            <span>
              {isUp ? "+" : "-"}
              {formatValue(Math.abs(frame.delta), node.unit)} ({isUp ? "+" : ""}
              {frame.deltaPct.toFixed(1)}%)
            </span>
          </span>
        </div>
        <div className="ats-controls">
          <button
            type="button"
            className="ats-speed-btn"
            title="Toggle playback speed"
            onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
          >
            {speed}×
          </button>
          <button
            type="button"
            className={"ats-play-btn" + (playing ? " is-playing" : "")}
            onClick={togglePlay}
            aria-label={playing ? "Pause chart animation" : finished ? "Replay chart animation" : "Play chart animation"}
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

      {node.subtitle && <p className="ats-subtitle">{node.subtitle}</p>}

      {/* Live Multi-Series Readout + Legend */}
      <div className="ats-readout-row">
        <div className="ats-primary-readout">
          <strong>{formatValue(frame.lead.curVal, node.unit)}</strong>
          <span>{frame.lead.nearestLabel}</span>
        </div>
        <div className="ats-legend">
          {frame.seriesFrames.map((sf) => (
            <span key={sf.id} className="ats-legend-item">
              <i
                className={sf.dashed ? "is-dashed" : ""}
                style={{ background: sf.dashed ? "transparent" : sf.color, borderColor: sf.color }}
                aria-hidden="true"
              />
              <span>{sf.label}:</span>
              <strong>{formatValue(sf.curVal, node.unit)}</strong>
            </span>
          ))}
        </div>
      </div>

      {/* Interactive SVG Canvas */}
      <div className="ats-svg-wrap" onMouseLeave={() => setHoverIdx(null)}>
        {inspectedPoint && inspectedSeriesVals && (
          <div
            className="ats-tooltip"
            style={{
              left: `${Math.min(62, Math.max(8, (inspectedPoint.x / vbWidth) * 100 - 12))}%`,
            }}
          >
            <div className="ats-tooltip-head">
              <strong>{inspectedPoint.label}</strong>
              {onFollowUp && <span className="ats-tooltip-hint">Click to ask</span>}
            </div>
            {inspectedSeriesVals.map((sv) => (
              <div key={sv.id} className="ats-tooltip-row">
                <i style={{ background: sv.color }} aria-hidden="true" />
                <span>{sv.label}</span>
                <strong>{formatValue(sv.point.value, node.unit)}</strong>
              </div>
            ))}
            {inspectedPoint.annotation && <p className="ats-tooltip-note">{inspectedPoint.annotation}</p>}
          </div>
        )}

        <svg
          className="ats-svg"
          viewBox={`0 0 ${vbWidth} ${vbHeight}`}
          role="img"
          aria-label={`${node.title} animated multi-series chart`}
        >
          <defs>
            <linearGradient id={`ats-area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={frame.lead.color} stopOpacity="0.22" />
              <stop offset="100%" stopColor={frame.lead.color} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Y-axis gridlines */}
          {geometry.ticks.map((tick) => (
            <g key={tick.value}>
              <line x1={padLeft} y1={tick.y} x2={vbWidth - padRight} y2={tick.y} className="ats-grid-line" />
              <text x={padLeft - 8} y={tick.y + 3.5} textAnchor="end" className="ats-axis-label">
                {tick.label}
              </text>
            </g>
          ))}

          {/* Ghost reference trajectories */}
          {geometry.plottedSeries.map((s) => (
            <path
              key={`ghost-${s.id}`}
              d={s.fullPath}
              className="ats-ghost-path"
              style={{ stroke: s.color }}
            />
          ))}

          {/* Primary area gradient fill */}
          {frame.lead.areaPath && <path d={frame.lead.areaPath} fill={`url(#ats-area-${gradId})`} />}

          {/* Active vertical hairline (hover takes precedence over leading playback edge) */}
          <line
            x1={inspectedPoint ? inspectedPoint.x : frame.lead.curX}
            y1={padTop}
            x2={inspectedPoint ? inspectedPoint.x : frame.lead.curX}
            y2={geometry.baselineY}
            className="ats-cursor-line"
          />

          {/* Growing multi-series paths */}
          {frame.seriesFrames.map((sf, sIdx) => (
            <path
              key={`active-${sf.id}`}
              d={sf.linePath}
              className={"ats-active-path" + (sf.dashed ? " is-dashed" : "")}
              style={{ stroke: sf.color, strokeWidth: sIdx === 0 ? 2.6 : 2 }}
            />
          ))}

          {/* Interactive milestone nodes + X-axis labels */}
          {geometry.plottedSeries[0]!.pts.map((pt, idx) => {
            const reached = idx <= frame.lead.nearestIdx || progress >= 0.99;
            const isHovered = hoverIdx === idx;
            const showLabel = idx === 0 || idx === pointCount - 1 || pointCount <= 7 || idx % 2 === 0;
            const hitW = (vbWidth - padLeft - padRight) / Math.max(1, pointCount - 1);
            return (
              <g key={`${pt.label}-${idx}`}>
                {reached && (
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isHovered ? 5 : 3.2}
                    className="ats-milestone-dot"
                    style={{ stroke: frame.lead.color }}
                  />
                )}
                {showLabel && (
                  <text
                    x={pt.x}
                    y={vbHeight - 8}
                    textAnchor={idx === 0 ? "start" : idx === pointCount - 1 ? "end" : "middle"}
                    className="ats-axis-label"
                  >
                    {pt.label}
                  </text>
                )}
                {/* Invisible generous hover & click target column */}
                <rect
                  x={pt.x - hitW / 2}
                  y={padTop}
                  width={Math.max(24, hitW)}
                  height={geometry.baselineY - padTop}
                  fill="transparent"
                  className={onFollowUp ? "ats-hit-column is-clickable" : "ats-hit-column"}
                  onMouseEnter={() => setHoverIdx(idx)}
                  onClick={() => askAboutPoint(idx)}
                />
              </g>
            );
          })}

          {/* Leading beacons for each active series */}
          {frame.seriesFrames.map((sf, idx) => (
            <g key={`beacon-${sf.id}`}>
              {playing && idx === 0 && (
                <circle cx={sf.curX} cy={sf.curY} r="9" className="ats-beacon-halo" style={{ fill: sf.color }} />
              )}
              <circle
                cx={sf.curX}
                cy={sf.curY}
                r={idx === 0 ? 4.6 : 3.4}
                className="ats-beacon-dot"
                style={{ fill: sf.color }}
              />
            </g>
          ))}
        </svg>
      </div>

      {/* Interactive Timeline Scrubber */}
      <div className="ats-scrubber-row">
        <span className="ats-scrub-edge">{primary.points[0]!.label}</span>
        <input
          type="range"
          className="ats-scrubber"
          min={0}
          max={1000}
          step={2}
          value={Math.round(progress * 1000)}
          aria-label={`Scrub ${node.title} timeline`}
          onChange={(e) => scrub(Number(e.target.value))}
        />
        <span className="ats-scrub-edge">{primary.points[pointCount - 1]!.label}</span>
      </div>
    </section>
  );
}
