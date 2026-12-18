import type { PickerApp } from "./app-picker-apps";

// HCS-D6: animate the active poster with CSS and SVG. Respect prefers-reduced-motion.
export const POSTER_KEYFRAMES = `
@keyframes pk-rot { to { transform: rotate(360deg); } }
@keyframes pk-draw { from { stroke-dashoffset: 340; } to { stroke-dashoffset: 0; } }
@keyframes pk-pulse { 0%,100% { opacity: .15; } 50% { opacity: 1; } }
.pk-draw { stroke-dasharray: 340; }
@media (prefers-reduced-motion: no-preference) {
  .pk-rot { animation: pk-rot 26s linear infinite; }
  .pk-draw { stroke-dashoffset: 340; animation: pk-draw 2.2s ease-out .15s forwards; }
  .pk-pulse { animation: pk-pulse 2.4s ease-in-out infinite; animation-delay: var(--d, 0s); }
}
`;

const INK = "#111";
const LOGO_COLS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const LOGO_ROWS = [0, 1, 2, 3, 4, 5];

// HCS-D6: red logo and curved text for HRIS, green pixel art and feature labels for HC.
export function Poster({ app: m }: { app: PickerApp }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 block overflow-hidden"
      style={{ color: INK }}
    >
      {m.id === "hris" ? <LogoPoster m={m} /> : <PixelPoster m={m} />}
    </span>
  );
}

function Meta({ m }: { m: PickerApp }) {
  return (
    <span className="absolute inset-x-3 bottom-3 flex items-end justify-between text-[10px] font-semibold tabular-nums">
      <span>2026</span>
      <span>
        ← → <b className="ml-1">■</b>
      </span>
      <span>{m.id === "hris" ? "01" : "02"}</span>
    </span>
  );
}

function LogoPoster({ m }: { m: PickerApp }) {
  const ring = `${m.name.toUpperCase()} ● ENERGY FOR THE FUTURE ● ${m.label.toUpperCase()} ● `;
  return (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 200 300"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full"
      >
        <defs>
          <path id="pk-ring" d="M100 120 m-56 0 a56 56 0 1 1 112 0 a56 56 0 1 1 -112 0" />
        </defs>
        <g className="pk-rot" style={{ transformOrigin: "100px 120px" }}>
          <text fontSize="8" fontWeight="700" fill="currentColor">
            <textPath href="#pk-ring" textLength="346" lengthAdjust="spacing">
              {ring}
            </textPath>
          </text>
        </g>
        <circle
          cx="100"
          cy="120"
          r="44"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="pk-draw"
        />
        <circle
          cx="100"
          cy="120"
          r="38"
          fill="none"
          stroke="currentColor"
          strokeWidth="0.8"
          className="pk-draw"
        />
        {LOGO_COLS.map((c) =>
          LOGO_ROWS.map((r) => (
            <rect
              key={`${c}-${r}`}
              x={52 + c * 8}
              y={196 + r * 9}
              width="4"
              height={4 + ((c * 7 + r * 3) % 5)}
              fill="currentColor"
              className="pk-pulse"
              style={{ ["--d" as string]: `${((c + r) % 8) * 0.25}s` }}
            />
          )),
        )}
      </svg>
      <img
        src="/logo/logo-vertical.webp"
        alt=""
        width={358}
        height={360}
        draggable={false}
        className="absolute top-[26%] left-1/2 h-[16%] w-auto -translate-x-1/2 select-none"
        style={{ filter: "brightness(0)" }}
      />
      <Meta m={m} />
    </>
  );
}

function seeded(title: string): boolean[][] {
  let h = 7;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const rows = 8;
  const half = 4;
  const grid: boolean[][] = [];
  for (let r = 0; r < rows; r++) {
    const left: boolean[] = [];
    for (let c = 0; c < half; c++) {
      h = (h * 1103515245 + 12345) >>> 0;
      left.push((h >>> 16) % 3 !== 0);
    }
    grid.push([...left, ...[...left].reverse()]);
  }
  return grid;
}

// Keep pixel art clear of the header (0–26) and footer (276–300).
function PixelPoster({ m }: { m: PickerApp }) {
  const toCells = (grid: boolean[][]) =>
    grid.flatMap((row, r) => row.flatMap((on, c) => (on ? [{ r, c }] : [])));
  const glyph = (key: string, y: number, cells: { r: number; c: number }[]) => (
    <g key={key}>
      {cells.map(({ r, c }) => (
        <rect
          key={`${r}-${c}`}
          x={52 + c * 12}
          y={y + r * 10}
          width="9"
          height="8"
          fill="currentColor"
          className="pk-pulse"
          style={{ ["--d" as string]: `${((r + c) % 9) * 0.22}s` }}
        />
      ))}
    </g>
  );
  return (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 200 300"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full"
      >
        {glyph("top", 30, toCells(seeded(m.name + m.label)))}
        <text fontSize="7" fontWeight="800" fill="currentColor">
          {m.words.slice(0, 4).map((w, i) => (
            <tspan key={w} x="52" y={128 + i * 11}>
              {w.toUpperCase()}
            </tspan>
          ))}
        </text>
        {glyph("bottom", 182, toCells(seeded(`${m.label}·${m.name}`)))}
      </svg>
      <Meta m={m} />
    </>
  );
}
