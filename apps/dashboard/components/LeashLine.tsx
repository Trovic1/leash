"use client";
/**
 * The leash: a line from the agent's tag to the vault's lock. Slack and gently
 * swaying while the agent is free; each strike ties a knot in it; on the third
 * the line snaps taut and the lock clicks shut.
 */
import { useEffect, useRef, useState } from "react";

const W = 560;
const Y = 46;
const X1 = 46;
const X2 = W - 46;
const SLACK = 30;

export function LeashLine({ frozen, strikes, label }: { frozen: boolean; strikes: number; label?: string }) {
  const path = useRef<SVGPathElement>(null);
  const knots = useRef<SVGGElement>(null);
  const sag = useRef(frozen ? 0 : SLACK);
  const vel = useRef(0);
  const [snapped, setSnapped] = useState(false);
  const first = useRef(true);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const t0 = performance.now();
    const draw = (s: number) => {
      const mid = (X1 + X2) / 2;
      path.current?.setAttribute("d", `M${X1},${Y} Q${mid},${Y + s * 2} ${X2},${Y}`);
      // Knots sit on the curve at fixed fractions.
      knots.current?.querySelectorAll("circle").forEach((c, i) => {
        const t = 0.3 + i * 0.2;
        const x = (1 - t) * (1 - t) * X1 + 2 * (1 - t) * t * mid + t * t * X2;
        const y = (1 - t) * (1 - t) * Y + 2 * (1 - t) * t * (Y + s * 2) + t * t * Y;
        c.setAttribute("cx", x.toFixed(1));
        c.setAttribute("cy", y.toFixed(1));
      });
    };
    if (reduce) {
      sag.current = frozen ? 0 : SLACK * 0.6;
      draw(sag.current);
      return;
    }
    draw(sag.current); // place the line and knots now, before the first frame
    const target = frozen ? 0 : SLACK;
    const stiff = frozen ? 0.16 : 0.035;
    const damp = frozen ? 0.62 : 0.86;
    const loop = (t: number) => {
      const sway = frozen ? 0 : Math.sin((t - t0) / 900) * 2.5;
      vel.current = (vel.current + (target + sway - sag.current) * stiff) * damp;
      sag.current += vel.current;
      draw(sag.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    if (frozen && !first.current) {
      setSnapped(true);
      const t = setTimeout(() => setSnapped(false), 600);
      return () => {
        clearTimeout(t);
        cancelAnimationFrame(raf);
      };
    }
    first.current = false;
    return () => cancelAnimationFrame(raf);
  }, [frozen]);

  return (
    <figure className={`leash ${frozen ? "taut" : ""} ${snapped ? "snap" : ""}`} aria-label={label}>
      <svg viewBox={`0 0 ${W} 112`} role="img" aria-hidden="true">
        {/* agent tag */}
        <g className="tag">
          <circle cx={X1 - 18} cy={Y} r="6" className="ring" />
          <rect x={X1 - 12} y={Y - 15} width="24" height="30" rx="12" className="tag-body" />
        </g>
        <path ref={path} className="line" d={`M${X1},${Y} Q${(X1 + X2) / 2},${Y + (frozen ? 0 : SLACK) * 2} ${X2},${Y}`} />
        <g ref={knots}>
          {[0, 1, 2].map((i) => (
            <circle key={i} r={i < strikes ? 5.5 : 0} className={`knot ${i < strikes ? "on" : ""}`} cx="0" cy="0" />
          ))}
        </g>
        {/* the vault's lock */}
        <g className="lock" transform={`translate(${X2 + 4}, ${Y - 6})`}>
          <path className="shackle" d="M-9,2 V-8 a9,9 0 0 1 18,0 V2" />
          <rect x="-14" y="0" width="28" height="24" rx="5" className="lock-body" />
          <circle cx="0" cy="11" r="3" className="keyhole" />
        </g>
      </svg>
    </figure>
  );
}
