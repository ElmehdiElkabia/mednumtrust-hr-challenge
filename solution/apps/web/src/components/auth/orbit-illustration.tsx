"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import styles from "./orbit-illustration.module.css";

const CX = 320;
const CY = 280;

type Orbit = { rx: number; ry: number; tilt: number };
/** Tilted like the OSIRIS mark's orbit (-32°). */
const ORBITS: Orbit[] = [
  { rx: 232, ry: 84, tilt: -32 },
  { rx: 196, ry: 66, tilt: 30 },
  { rx: 132, ry: 44, tilt: 84 },
];

type Source = { orbit: number; at: number; kind: "document" | "record" | "learned"; label: string; en: string };
/** Real names from the challenge dataset: SharePoint documents, an HRIS table, a learned correction. */
const SOURCES: Source[] = [
  { orbit: 0, at: 150, kind: "document", label: "Télétravail v3 · §3", en: "Remote work v3 · §3" },
  { orbit: 0, at: 330, kind: "record", label: "SIRH · leave_balances", en: "HRIS · leave_balances" },
  { orbit: 1, at: 180, kind: "document", label: "FAQ RH", en: "HR FAQ" },
  { orbit: 2, at: 180, kind: "document", label: "Congés & absences 2026", en: "Leave & absences 2026" },
  { orbit: 1, at: 30, kind: "learned", label: "Correction RH", en: "HR correction" },
];

function pointOn({ rx, ry, tilt }: Orbit, degrees: number): [number, number] {
  const t = (degrees * Math.PI) / 180;
  const a = (tilt * Math.PI) / 180;
  const x = CX + rx * Math.cos(t) * Math.cos(a) - ry * Math.sin(t) * Math.sin(a);
  const y = CY + rx * Math.cos(t) * Math.sin(a) + ry * Math.sin(t) * Math.cos(a);
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}

const NODES = SOURCES.map((s, i) => {
  const [x, y] = pointOn(ORBITS[s.orbit]!, s.at);
  // A gentle curve toward the eye, bowing away from the centre line.
  const mx = (x + CX) / 2 + (y - CY) * 0.18;
  const my = (y + CY) / 2 - (x - CX) * 0.18;
  return { ...s, i, x, y, path: `M${x} ${y}Q${mx.toFixed(1)} ${my.toFixed(1)} ${CX} ${CY}`, right: x >= CX };
});

const TICKS = Array.from({ length: 36 }, (_, i) => {
  const a = (i * 10 * Math.PI) / 180;
  const inner = i % 9 === 0 ? 250 : 258;
  return [CX + inner * Math.cos(a), CY + inner * Math.sin(a), CX + 264 * Math.cos(a), CY + 264 * Math.sin(a)].map((v) => v.toFixed(1));
});

const nodeColor = (kind: Source["kind"]) => (kind === "learned" ? "var(--color-brass)" : "var(--color-mint)");

/**
 * Decorative map of the product's promise: HR documents and HRIS records on
 * orbits around an answer (the mark's eye), linked to it one at a time.
 */
export function OrbitIllustration({ lang, label, className }: { lang: "fr" | "en"; label: string; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);

  // Pointer parallax across the whole brand panel, skipped for reduced motion.
  useEffect(() => {
    const svg = ref.current;
    const panel = svg?.closest("aside");
    if (!svg || !panel || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = panel.getBoundingClientRect();
        svg.style.setProperty("--px", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
        svg.style.setProperty("--py", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
      });
    };
    const onLeave = () => {
      svg.style.setProperty("--px", "0");
      svg.style.setProperty("--py", "0");
    };
    panel.addEventListener("pointermove", onMove);
    panel.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      panel.removeEventListener("pointermove", onMove);
      panel.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <svg ref={ref} viewBox="0 0 640 560" role="img" aria-label={label} className={cn(styles.map, className)}>
      <g className={cn(styles.layer, styles.far)}>
        {[78, 160, 236].map((r) => (
          <circle key={r} cx={CX} cy={CY} r={r} className={styles.ring} />
        ))}
        {TICKS.map(([x1, y1, x2, y2], i) => (
          <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className={styles.tick} />
        ))}
      </g>

      <g className={cn(styles.layer, styles.mid)}>
        {ORBITS.map((o, i) => (
          <ellipse
            key={i}
            cx={CX}
            cy={CY}
            rx={o.rx}
            ry={o.ry}
            transform={`rotate(${o.tilt} ${CX} ${CY})`}
            pathLength={1}
            className={styles.orbit}
            style={{ "--i": i } as CSSProperties}
          />
        ))}
        {NODES.map((n) => (
          <path key={`base-${n.i}`} d={n.path} className={styles.threadBase} />
        ))}
        {NODES.map((n) => (
          <path
            key={`thread-${n.i}`}
            d={n.path}
            pathLength={1}
            className={styles.thread}
            data-lead={n.i === 0 ? "" : undefined}
            style={{ "--i": n.i, "--node": nodeColor(n.kind) } as CSSProperties}
          />
        ))}
      </g>

      <g className={cn(styles.layer, styles.near)}>
        <circle cx={CX} cy={CY} r={30} className={styles.pulse} />
        <circle cx={CX} cy={CY} r={30} className={styles.eye} />
        <circle cx={CX} cy={CY} r={11} className={styles.pupil} />
        {/* The mark's four-point star. */}
        <path
          className={styles.star}
          d="M492 70c1.6 9.4 4.8 12.6 14.2 14.2-9.4 1.6-12.6 4.8-14.2 14.2-1.6-9.4-4.8-12.6-14.2-14.2 9.4-1.6 12.6-4.8 14.2-14.2Z"
        />
        {NODES.map((n) => {
          const style = { "--i": n.i, "--node": nodeColor(n.kind) } as CSSProperties;
          const lead = n.i === 0 ? "" : undefined;
          return (
            <g key={`node-${n.i}`}>
              {n.kind === "record" ? (
                <rect x={n.x - 6} y={n.y - 6} width={12} height={12} transform={`rotate(45 ${n.x} ${n.y})`} className={styles.node} style={style} data-lead={lead} />
              ) : n.kind === "document" ? (
                <rect x={n.x - 5.5} y={n.y - 7} width={11} height={14} rx={2} className={styles.node} style={style} data-lead={lead} />
              ) : (
                <circle cx={n.x} cy={n.y} r={6.5} className={styles.node} style={style} data-lead={lead} />
              )}
              <text
                x={n.right ? n.x + 14 : n.x - 14}
                y={n.y + 4}
                textAnchor={n.right ? "start" : "end"}
                className={styles.label}
                style={style}
                data-lead={lead}
              >
                {lang === "en" ? n.en : n.label}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}
