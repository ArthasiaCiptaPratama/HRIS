import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { PICKER_APPS, type PickerApp, type PickerAppId, POSTER_COLORS } from "./app-picker-apps";
import { POSTER_KEYFRAMES, Poster } from "./app-picker-posters";

const SWIPE_PX = 40;
const WHEEL_COOLDOWN_MS = 500;
// HCS-D8: all cards use the same active and inactive sizes.
const COLLAPSED_HEIGHT = 82;

// Normalize wheel deltas from lines and pages to pixels.
function wheelPixels(e: { deltaX: number; deltaY: number; deltaMode: number }): number {
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (e.deltaMode === 1) return d * 16;
  if (e.deltaMode === 2) return d * 400;
  return d;
}

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => {
    try {
      return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    let mq: MediaQueryList | undefined;
    try {
      mq = typeof window.matchMedia === "function" ? window.matchMedia(query) : undefined;
    } catch {
      mq = undefined;
    }
    if (!mq?.addEventListener) return;
    const update = () => setOn(Boolean(mq?.matches));
    mq.addEventListener("change", update);
    return () => mq?.removeEventListener("change", update);
  }, [query]);
  return on;
}

/** Follow fine pointers with a white dot when motion is enabled. */
function CursorDot({ area }: { area: React.RefObject<HTMLElement | null> }) {
  const dot = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = area.current;
    const d = dot.current;
    if (!el || !d) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        d.style.opacity = "1";
        d.style.transform = `translate3d(${e.clientX - 4}px, ${e.clientY - 4}px, 0)`;
      });
    };
    const leave = () => {
      cancelAnimationFrame(raf);
      d.style.opacity = "0";
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, [area]);
  return (
    <span
      ref={dot}
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 z-50 size-2 rounded-full bg-white opacity-0 transition-opacity duration-200"
    />
  );
}

/** The selected card expands to show its poster (HCS-D1/D6). */
export function AppPickerDeck({
  apps = PICKER_APPS,
  hcAvailable,
  onOpen,
}: {
  apps?: PickerApp[];
  hcAvailable: boolean;
  onOpen: (app: PickerAppId) => void;
}) {
  const [active, setActive] = useState(0);
  const [moving, setMoving] = useState(false);
  const drag = useRef<{ id: number; x: number; swiped: boolean } | null>(null);
  const suppressClick = useRef(false);
  const lastWheel = useRef(0);
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const section = useRef<HTMLElement>(null);
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const fine = useMedia("(pointer: fine)");
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setMoving(active >= 0);
    const t = setTimeout(() => setMoving(false), 650);
    return () => clearTimeout(t);
  }, [active]);

  const current = apps[active] ?? apps[0];
  if (!current) return null;

  const go = (i: number, focus = false) => {
    const target = Math.max(0, Math.min(apps.length - 1, i));
    setActive(target);
    if (focus) cards.current[target]?.focus();
  };

  return (
    <section
      ref={section}
      className="flex min-h-svh flex-col items-center justify-center gap-6 bg-neutral-950 px-0 py-8 text-neutral-100"
      aria-label="Pilih aplikasi"
    >
      <style>{POSTER_KEYFRAMES}</style>
      <fieldset
        aria-label="Pilih aplikasi"
        className="m-0 w-full min-w-0 touch-pan-y border-0 p-0 select-none"
        onKeyDown={(e) => {
          // Enter and Space activate the focused button.
          if (e.key === "ArrowRight") {
            e.preventDefault();
            go(active + 1, true);
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            go(active - 1, true);
          }
        }}
        onWheel={(e) => {
          const now = Date.now();
          if (now - lastWheel.current < WHEEL_COOLDOWN_MS) return;
          const d = wheelPixels(e);
          if (Math.abs(d) < 10) return;
          lastWheel.current = now;
          go(active + (d > 0 ? 1 : -1));
        }}
        onPointerDown={(e) => {
          // Start tracking only the primary pointer and button.
          if (!e.isPrimary || e.button !== 0) return;
          drag.current = { id: e.pointerId, x: e.clientX, swiped: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId || d.swiped) return;
          // Stop tracking if the mouse button was released before capture.
          if (e.pointerType === "mouse" && e.buttons === 0) {
            drag.current = null;
            return;
          }
          const dx = e.clientX - d.x;
          if (Math.abs(dx) < SWIPE_PX) return;
          d.swiped = true;
          // Capture only after a swipe so ordinary clicks reach the button.
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Pointer capture may be unavailable.
          }
          go(active + (dx < 0 ? 1 : -1));
        }}
        onPointerLeave={(e) => {
          // Cancel tracking when the pointer leaves the deck before capture.
          if (drag.current?.id === e.pointerId && !drag.current.swiped) drag.current = null;
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          drag.current = null;
          if (!d.swiped) return;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // Pointer capture may already be released.
          }
          // Suppress the click generated by a swipe inside the deck.
          suppressClick.current = true;
          setTimeout(() => {
            suppressClick.current = false;
          }, 50);
        }}
        onPointerCancel={(e) => {
          if (drag.current?.id === e.pointerId) drag.current = null;
        }}
        onClickCapture={(e) => {
          if (!suppressClick.current) return;
          suppressClick.current = false;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {/* Use a viewport-sized wrapper so percentage card heights resolve on first load. */}
        <div className="relative mx-auto h-[min(48svh,560px)] min-h-[340px] sm:h-[min(58svh,560px)] w-full overflow-x-clip [--a:224px] [--g:8px] [--s:64px] sm:[--a:268px] sm:[--g:10px] sm:[--s:128px]">
          <div
            className={cn(
              "absolute top-0 left-1/2 flex h-full items-center gap-[var(--g)] transition-transform duration-700 ease-out",
              reduced && "transition-none",
            )}
            style={{
              // Center both cards using the combined poster, spine, and gap widths.
              transform: "translateX(calc(-1 * (var(--a) + var(--s) + var(--g)) / 2))",
            }}
          >
            {apps.map((m, i) => {
              const on = i === active;
              const dist = Math.abs(i - active);
              const height = on ? 100 : COLLAPSED_HEIGHT;
              const color = POSTER_COLORS[m.id];
              return (
                <div
                  key={m.id}
                  className={cn(
                    "relative shrink-0 transition-[width,height] duration-700 ease-out",
                    on ? "w-[var(--a)]" : "w-[var(--s)]",
                    reduced && "transition-none",
                  )}
                  style={{
                    height: `${height}%`,
                    transitionDelay: reduced ? undefined : `0ms, ${Math.min(dist, 8) * 35}ms`,
                  }}
                >
                  <button
                    ref={(el) => {
                      cards.current[i] = el;
                    }}
                    type="button"
                    aria-pressed={on}
                    aria-disabled={on && m.id === "hc" && !hcAvailable ? true : undefined}
                    aria-label={`${m.name} — ${m.label}`}
                    onClick={() => {
                      if (!on) go(i);
                      else if (m.id !== "hc" || hcAvailable) onOpen(m.id);
                    }}
                    style={on ? { backgroundColor: color } : undefined}
                    className={cn(
                      "focus-visible:ring-ring absolute inset-0 overflow-hidden rounded-sm text-left outline-none transition-colors duration-500 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-950",
                      on
                        ? "text-neutral-900"
                        : m.id === "hris"
                          ? i % 2
                            ? "bg-[#1f1715] text-neutral-500 hover:bg-neutral-800"
                            : "bg-[#241816] text-neutral-500 hover:bg-neutral-800"
                          : i % 2
                            ? "bg-[#151b17] text-neutral-500 hover:bg-neutral-800"
                            : "bg-[#18201a] text-neutral-500 hover:bg-neutral-800",
                    )}
                  >
                    {on ? (
                      <>
                        <Poster app={m} />
                        <span
                          aria-hidden="true"
                          className="absolute top-2 left-3 text-[10px] font-semibold tabular-nums"
                        >
                          {String(i + 1).padStart(2, "0")} · {m.label}
                        </span>
                      </>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 flex flex-col gap-2 overflow-hidden p-1.5 opacity-60 sm:p-2"
                      >
                        <span className="text-[10px] tabular-nums">
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        <span className="flex min-h-0 flex-1 gap-1.5">
                          <span className="min-h-0 overflow-hidden text-[11px] leading-tight font-semibold tracking-wide whitespace-nowrap [writing-mode:vertical-rl]">
                            {m.name}
                          </span>
                          <span className="min-h-0 overflow-hidden text-[10px] leading-tight whitespace-pre [writing-mode:vertical-rl]">
                            {m.words.join("\n")}
                          </span>
                        </span>
                        <span className="text-[10px]">→</span>
                      </span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </fieldset>

      <div
        aria-live="polite"
        className={cn(
          "flex flex-col items-center gap-0.5 text-center transition-opacity duration-300",
          moving && !reduced ? "opacity-40" : "opacity-100",
        )}
      >
        <p className="text-base font-medium">{current.name}</p>
        <p className="text-sm text-neutral-400 tabular-nums">
          → {String(active + 1).padStart(2, "0")} · {current.label}
        </p>
      </div>
      <button
        type="button"
        disabled={current.id === "hc" && !hcAvailable}
        onClick={() => onOpen(current.id)}
        className="min-h-11 rounded-full bg-neutral-100 px-6 text-sm font-semibold text-neutral-900 outline-none hover:bg-white focus-visible:ring-2 focus-visible:ring-neutral-100 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-950 disabled:opacity-50"
      >
        {current.id === "hc" && !hcAvailable
          ? "Hanya akun uji di mode lokal"
          : `Masuk ke ${current.label}`}
      </button>
      <p className="px-4 text-center text-xs text-neutral-500">
        Geser, gulir, atau tekan ← → untuk berpindah; Enter pada kartu terpilih untuk masuk.
      </p>
      {fine && !reduced ? <CursorDot area={section} /> : null}
    </section>
  );
}
