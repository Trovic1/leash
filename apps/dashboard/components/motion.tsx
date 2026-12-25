"use client";
/**
 * Small motion kit. Everything here moves only transform and opacity (plus SVG
 * strokes), and stands still for people who ask for reduced motion.
 */
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(m.matches);
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** True on a desktop pointer with motion allowed: the cursor effects run only here. */
function finePointer() {
  return (
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Counts up from 0 the first time it scrolls into view, then rolls to new values. */
export function CountUp({ value, decimals = 0, className }: { value: number; decimals?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  const seen = useRef(false);
  const [text, setText] = useState(fmt(0, decimals));

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const run = () => {
      const from = shown.current;
      if (reduce || from === value) {
        shown.current = value;
        setText(fmt(value, decimals));
        return;
      }
      const t0 = performance.now();
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / 900);
        const v = from + (value - from) * (1 - Math.pow(1 - p, 3));
        shown.current = v;
        setText(fmt(v, decimals));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      // Always land on the real figure, even if frames are paused (hidden tab).
      done = window.setTimeout(() => {
        cancelAnimationFrame(raf);
        shown.current = value;
        setText(fmt(value, decimals));
      }, 950);
    };
    let done = 0;
    if (seen.current) {
      run();
      return () => {
        cancelAnimationFrame(raf);
        clearTimeout(done);
      };
    }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        seen.current = true;
        io.disconnect();
        run();
      }
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
      clearTimeout(done);
    };
  }, [value, decimals]);

  return (
    <span ref={ref} className={`num ${className ?? ""}`}>
      {text}
    </span>
  );
}

function fmt(n: number, decimals: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** A label that slides the old text up and the new one in from below. */
export function SwapText({ text }: { text: string }) {
  const [items, setItems] = useState([{ text, key: 0 }]);
  const key = useRef(0);
  useEffect(() => {
    setItems((cur) => {
      if (cur[cur.length - 1].text === text) return cur;
      key.current += 1;
      return [{ ...cur[cur.length - 1], key: cur[cur.length - 1].key }, { text, key: key.current }].slice(-2);
    });
  }, [text]);
  return (
    <span className="swap" aria-live="polite">
      {items.map((it, i) => (
        <span key={it.key} aria-hidden={items.length > 1 && i === 0 ? true : undefined} className={items.length > 1 && i === 0 ? "swap-out" : items.length > 1 ? "swap-in" : ""}>
          {it.text}
        </span>
      ))}
    </span>
  );
}

/** A circle that draws itself, then the tick. */
export function SuccessCheck({ size = 20 }: { size?: number }) {
  return (
    <svg className="check-draw" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M7.5 12.5l3 3 6-6.5" />
    </svg>
  );
}

// ---- toasts ------------------------------------------------------------------

type Toast = { id: number; text: string; href?: string; kind: "ok" | "error" | "info"; leaving?: boolean };
const ToastCtx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setToasts((ts) => ts.filter((t) => t.id !== id)), 220);
  }, []);
  const push = useCallback(
    (t: Omit<Toast, "id">) => {
      const id = next.current++;
      setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
      setTimeout(() => dismiss(id), t.kind === "error" ? 9000 : 5000);
    },
    [dismiss],
  );
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind} ${t.leaving ? "leaving" : ""}`}>
            {t.kind === "ok" && <SuccessCheck size={18} />}
            <span>{t.text}</span>
            {t.href && (
              <a className="more" href={t.href} target="_blank" rel="noreferrer">
                View tx <span className="arrow">→</span>
              </a>
            )}
            <button className="toast-x" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---- cursor layer: ring, magnetic buttons, scroll bar ------------------------

export function CursorLayer() {
  const ring = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => {
      const h = document.documentElement;
      const p = h.scrollHeight > h.clientHeight ? h.scrollTop / (h.scrollHeight - h.clientHeight) : 0;
      if (bar.current) bar.current.style.transform = `scaleX(${p})`;
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    if (!finePointer()) return () => window.removeEventListener("scroll", onScroll);

    document.documentElement.classList.add("has-ring");
    let x = -100, y = -100, rx = -100, ry = -100, big = false, raf = 0;
    const loop = () => {
      rx += (x - rx) * 0.22;
      ry += (y - ry) * 0.22;
      if (ring.current) ring.current.style.transform = `translate(${rx}px, ${ry}px) scale(${big ? 1.9 : 1})`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    let magnet: HTMLElement | null = null;
    const onMove = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      const t = e.target as HTMLElement;
      big = !!t.closest("a, button, summary, input, select, [data-hot]");
      const m = t.closest<HTMLElement>("[data-magnet]");
      if (magnet && magnet !== m) magnet.style.transform = "";
      magnet = m;
      if (m) {
        const r = m.getBoundingClientRect();
        const dx = (x - (r.left + r.width / 2)) * 0.18;
        const dy = (y - (r.top + r.height / 2)) * 0.28;
        m.style.transform = `translate(${dx}px, ${dy}px)`;
      }
    };
    const onLeave = () => {
      x = y = -100;
    };
    window.addEventListener("pointermove", onMove);
    document.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      document.documentElement.classList.remove("has-ring");
    };
  }, []);

  return (
    <>
      <div className="scrollbar" ref={bar} aria-hidden="true" />
      <div className="cursor-ring" ref={ring} aria-hidden="true" />
    </>
  );
}

/** Tilts toward the pointer (up to 8°) with a soft glare. Desktop only. */
export function Tilt({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !finePointer()) return;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width;
      const py = (e.clientY - r.top) / r.height;
      el.style.transform = `perspective(800px) rotateX(${(0.5 - py) * 8}deg) rotateY(${(px - 0.5) * 8}deg)`;
      el.style.setProperty("--gx", `${px * 100}%`);
      el.style.setProperty("--gy", `${py * 100}%`);
      el.classList.add("tilting");
    };
    const leave = () => {
      el.style.transform = "";
      el.classList.remove("tilting");
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, []);
  return (
    <div ref={ref} className={`tilt ${className ?? ""}`}>
      {children}
      <span className="glare" aria-hidden="true" />
    </div>
  );
}

/** Adds `in` to every [data-reveal] element the first time it scrolls into view. */
export function Reveals() {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>("[data-reveal]:not(.in)");
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -8% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  });
  return null;
}
