"use client";
import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

const CX = 200;
const CY = 200;
const R = 160;

const angle = (f: number) => Math.PI * (1 - Math.min(1, Math.max(0, f)));
const at = (f: number, r: number) => [CX + r * Math.cos(angle(f)), CY - r * Math.sin(angle(f))] as const;
const pt = (p: readonly [number, number]) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;

function sector(a: number, b: number) {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return `M${CX} ${CY}L${pt(at(lo, R))}A${R} ${R} 0 0 1 ${pt(at(hi, R))}Z`;
}

/** The gnomon's shadow: broad at the foot, narrow at the rim. */
function shadow(f: number) {
  const t = angle(f);
  const nx = Math.sin(t) * 6;
  const ny = Math.cos(t) * 6;
  const [x, y] = at(f, R);
  return `M${(CX - nx).toFixed(2)} ${(CY - ny).toFixed(2)}L${pt([x, y])}L${(CX + nx).toFixed(2)} ${(CY + ny).toFixed(2)}Z`;
}

interface Props {
  /** Where the agreed date sits on the dial, 0 to 1. */
  promised: number;
  /** Where the shadow falls, 0 to 1. */
  shade: number;
  /** Divisions along the rim, usually days. */
  ticks: number;
  /** Extra moments to mark on the rim, such as draws. */
  marks?: number[];
  labels: { promised: string; shade: string; together?: string };
  /** Fill the gap between the two hands. */
  gap?: boolean;
  description: string;
}

/** Two hands on a half dial. The amber one is the date you agreed; the shadow is the clock. */
export function Dial({ promised, shade, ticks, marks = [], labels, gap = false, description }: Props) {
  const still = useReducedMotion();
  const hand = useRef<SVGLineElement>(null);
  const sun = useRef<SVGCircleElement>(null);
  const dark = useRef<SVGPathElement>(null);
  const wedge = useRef<SVGPathElement>(null);
  const now = useRef({ p: 0, s: 0 });

  useEffect(() => {
    const draw = () => {
      const { p, s } = now.current;
      const [x, y] = at(p, R);
      hand.current?.setAttribute("x2", x.toFixed(2));
      hand.current?.setAttribute("y2", y.toFixed(2));
      sun.current?.setAttribute("cx", x.toFixed(2));
      sun.current?.setAttribute("cy", y.toFixed(2));
      dark.current?.setAttribute("d", shadow(s));
      wedge.current?.setAttribute("d", sector(p, s));
    };
    const from = { ...now.current };
    if (still) {
      now.current = { p: promised, s: shade };
      draw();
      return;
    }
    // First the hands travel together, then they part. That order is the whole story.
    const together = animate(0, 1, {
      duration: 0.7,
      ease: [0.3, 0, 0.2, 1],
      onUpdate: (v) => {
        now.current.p = from.p + (promised - from.p) * v;
        now.current.s = gap ? from.s + (promised - from.s) * v : from.s + (shade - from.s) * v;
        draw();
      },
    });
    const part = gap
      ? animate(0, 1, {
          delay: 0.75,
          type: "spring",
          stiffness: 60,
          damping: 14,
          onUpdate: (v) => {
            if (v === 0) return;
            now.current = { p: promised, s: promised + (shade - promised) * v };
            draw();
          },
        })
      : null;
    return () => {
      together.stop();
      part?.stop();
    };
  }, [promised, shade, gap, still]);

  const close = Math.abs(promised - shade) < 0.075;
  const label = (f: number, text: string, cls: string) => {
    const [x, y] = at(f, R + 15);
    const side = Math.cos(angle(f));
    return (
      <text x={x.toFixed(2)} y={(y + 3).toFixed(2)} textAnchor={side > 0.25 ? "start" : side < -0.25 ? "end" : "middle"} className={`tick font-semibold ${cls}`}>
        {text}
      </text>
    );
  };
  const step = Math.max(1, Math.ceil(ticks / 60));
  return (
    <svg viewBox="-38 18 476 192" className="block w-full" role="img" aria-label={description}>
      <path d={`M${CX - R} ${CY}A${R} ${R} 0 0 1 ${CX + R} ${CY}`} fill="var(--raised)" stroke="var(--edge)" strokeWidth="1.2" />
      {Array.from({ length: Math.floor(ticks / step) + 1 }, (_, i) => {
        const f = (i * step) / ticks;
        const week = (i * step) % 7 === 0;
        const [a, b] = [at(f, R), at(f, R - (week ? 11 : 6))];
        return (
          <line
            key={f}
            x1={a[0].toFixed(2)}
            y1={a[1].toFixed(2)}
            x2={b[0].toFixed(2)}
            y2={b[1].toFixed(2)}
            stroke="var(--edge)"
            strokeWidth={week ? 1.2 : 0.7}
          />
        );
      })}
      {gap && <path ref={wedge} fill="var(--shade)" opacity="0.16" />}
      <path ref={dark} fill="var(--shade)" />
      <line ref={hand} x1={CX} y1={CY} x2={CX - R} y2={CY} stroke="var(--sun)" strokeWidth="2.5" strokeLinecap="round" />
      <circle ref={sun} cx={CX - R} cy={CY} r="6" fill="var(--sun)" stroke="var(--paper)" strokeWidth="2" />
      {marks.map((m, i) => {
        const [x, y] = at(m, R - 20);
        return <circle key={i} cx={x.toFixed(2)} cy={y.toFixed(2)} r="4" fill="var(--ink)" stroke="var(--paper)" strokeWidth="1.5" />;
      })}
      <path d={`M${CX - 13} ${CY}L${CX} ${CY - 15}L${CX + 13} ${CY}Z`} fill="var(--ink)" />
      <line x1={CX - R - 18} x2={CX + R + 18} y1={CY} y2={CY} stroke="var(--ink)" strokeWidth="2" />
      {close ? (
        label(Math.max(promised, shade), labels.together ?? labels.promised, "fill-ink!")
      ) : (
        <>
          {label(promised, labels.promised, "fill-ink!")}
          {label(shade, labels.shade, "fill-ink!")}
        </>
      )}
    </svg>
  );
}
