"use client";
/**
 * The footer wordmark: five thick letters that turn to face the pointer.
 * On a phone they follow the finger, and sway on their own when nobody touches
 * them. Flat with reduced motion, and paused while off screen.
 */
import { CSSProperties, useEffect, useRef } from "react";

const LAYERS = 9;
const MAX = 25; // degrees
const IDLE_AFTER = 1600; // ms without a pointer before the sway takes over

export function FootMark() {
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const letters = [...el.querySelectorAll<HTMLElement>(".fm-letter")];
    const now = letters.map(() => ({ x: 0, y: 0 }));
    let centres: { x: number; y: number }[] = [];
    let pointer = { x: 0, y: 0, t: -Infinity };
    let raf = 0;

    // Layout is read here, not on every frame.
    const measure = () => {
      centres = letters.map((l) => {
        const r = l.parentElement!.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
    };
    const clamp = (n: number) => Math.max(-MAX, Math.min(MAX, n));
    const frame = (t: number) => {
      const idle = t - pointer.t > IDLE_AFTER;
      letters.forEach((l, i) => {
        const ty = idle ? Math.sin(t / 1100 + i * 0.55) * 14 : clamp(((pointer.x - centres[i].x) / window.innerWidth) * 60);
        const tx = idle ? Math.cos(t / 1400 + i * 0.4) * 5 : clamp(((centres[i].y - pointer.y) / window.innerHeight) * 50);
        const c = now[i];
        c.x += (tx - c.x) * 0.1;
        c.y += (ty - c.y) * 0.1;
        l.style.transform = `rotateX(${c.x.toFixed(2)}deg) rotateY(${c.y.toFixed(2)}deg)`;
      });
      raf = requestAnimationFrame(frame);
    };
    const move = (e: PointerEvent) => (pointer = { x: e.clientX, y: e.clientY, t: performance.now() });
    // A scrolling finger cancels pointer events, so follow touches as well.
    const touch = (e: TouchEvent) => {
      const p = e.touches[0];
      if (p) pointer = { x: p.clientX, y: p.clientY, t: performance.now() };
    };

    const start = () => {
      measure();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
      window.addEventListener("pointermove", move, { passive: true });
      window.addEventListener("touchmove", touch, { passive: true });
      window.addEventListener("scroll", measure, { passive: true });
      window.addEventListener("resize", measure);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("touchmove", touch);
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
    const io = new IntersectionObserver(([e]) => (e.isIntersecting ? start() : stop()));
    io.observe(el);
    return () => {
      io.disconnect();
      stop();
    };
  }, []);

  return (
    <p ref={ref} className="foot-mark">
      <span className="sr-only">Leash</span>
      {[..."Leash"].map((c, i) => (
        <span key={i} className="fm-cell" aria-hidden="true">
          <span className="fm-letter">
            {Array.from({ length: LAYERS }, (_, d) => (
              <span key={d} className={d === LAYERS - 1 ? "fm-face" : "fm-side"} style={{ "--d": d } as CSSProperties}>
                {c}
              </span>
            ))}
          </span>
        </span>
      ))}
    </p>
  );
}
