// Our own SVG case diagrams (see "Layer 1" in docs/design-spec.md).
//
// F2L uses a three-quarter view of U, F and R. Last-layer diagrams look
// down on U with the adjacent side row folded out. Green is always in front.
import { FACELETS } from "./facelets";
import type { Mask } from "./sets";
import type { CubeState, Face } from "./types";

export const FACE_COLORS: Record<Face, string> = {
  U: "#ffd500", // yellow
  D: "#ffffff", // white
  F: "#009b48", // green
  B: "#0046ad", // blue
  R: "#ff5800", // orange
  L: "#b71234", // red
};
const MASKED = "#9a9a9a";
const STROKE = "#1c1c1c";

/** "net" unfolds all six faces: U on top, L F R B across the middle, D below F. */
export type View = "full" | "last-layer" | "net";

/** Every piece shown in full color. */
export const NO_MASK: Mask = () => "regular";

// Where each face's top-left sticker sits in the net, in sticker cells.
const NET_ORIGIN: Record<Face, [number, number]> = { U: [3, 0], L: [0, 3], F: [3, 3], R: [6, 3], B: [9, 3], D: [3, 6] };

/** Grid cell (x, y) of a sticker, with U's top-left sticker at (0, 0). */
function cellOf(face: Face, row: number, col: number): [number, number] | undefined {
  switch (face) {
    case "U": return [col, row];
    case "F": return [col, 3 + row];
    case "R": return [3 + row, 2 - col];
    case "B": return [2 - col, -1 - row];
    case "L": return [-1 - row, col];
    case "D": return undefined;
  }
}

interface Sticker { face: Face; row: number; col: number; fill: string }

export function stickers(state: CubeState, mask: Mask): Sticker[] {
  const out: Sticker[] = [];
  for (const orbit of ["EDGES", "CORNERS"] as const) {
    const n = orbit === "EDGES" ? 2 : 3;
    FACELETS[orbit].forEach((slotStickers, slot) => {
      const piece = state[orbit].pieces[slot]!;
      const o = state[orbit].orientation[slot]!;
      slotStickers.forEach(([face, row, col], k) => {
        const home = FACELETS[orbit][piece]![(((k - o) % n) + n) % n]![0];
        const m = mask(orbit, piece);
        const fill =
          m === "dim" ? MASKED : m === "top-only" ? (home === "U" ? FACE_COLORS.U : MASKED) : FACE_COLORS[home];
        out.push({ face, row, col, fill });
      });
    });
  }
  // Centers are always home once the closing rotation is applied.
  FACELETS.CENTERS.forEach((slotStickers) => {
    const [face, row, col] = slotStickers[0]!;
    const dim = face === "U" && mask("EDGES", 0) === "dim";
    out.push({ face, row, col, fill: dim ? MASKED : FACE_COLORS[face] });
  });
  return out;
}

type Point = readonly [number, number];
type Quad = readonly [Point, Point, Point, Point];

// Corners in face-local order: top-left, top-right, bottom-right, bottom-left.
// Shared corners keep the three visible faces joined along their edges.
const CUBE_FACES: Partial<Record<Face, Quad>> = {
  U: [[85, 31], [157, 46], [108, 79], [29, 55]],
  F: [[29, 55], [108, 79], [108, 165], [37, 125]],
  R: [[108, 79], [157, 46], [151, 119], [108, 165]],
};

function facePoint(quad: Quad, row: number, col: number): string {
  const u = col / 3, v = row / 3;
  const weights = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v];
  return [0, 1].map((axis) => fmt(quad.reduce((sum, p, i) => sum + p[axis]! * weights[i]!, 0))).join(",");
}

export function renderDiagram(state: CubeState, mask: Mask, view: View, label: string): string {
  const all = stickers(state, mask);
  let shapes: string[];
  let vb: string;
  if (view === "full") {
    vb = "18 20 150 156";
    shapes = all.flatMap((s) => {
      const quad = CUBE_FACES[s.face];
      if (!quad) return [];
      const points = [[s.row, s.col], [s.row, s.col + 1], [s.row + 1, s.col + 1], [s.row + 1, s.col]]
        .map(([row, col]) => facePoint(quad, row!, col!)).join(" ");
      return [`<polygon points="${points}" fill="${s.fill}"/>`];
    });
  } else if (view === "net") {
    const gap = 0.06;
    vb = "-0.1 -0.1 12.2 9.2";
    shapes = all.map((s) => {
      const [ox, oy] = NET_ORIGIN[s.face];
      return `<rect x="${fmt(ox + s.col + gap / 2)}" y="${fmt(oy + s.row + gap / 2)}" width="${fmt(1 - gap)}" height="${fmt(1 - gap)}" rx="0.08" fill="${s.fill}"/>`;
    });
  } else {
    const thin = 0.4;
    const gap = 0.08;
    vb = "-0.5 -0.5 4 4";
    shapes = all.flatMap((s) => {
      if (s.face === "D" || (s.face !== "U" && s.row >= 1)) return [];
      const cell = cellOf(s.face, s.row, s.col);
      if (!cell) return [];
      let [x, y] = cell;
      let w = 1, h = 1;
      if (s.face === "F") { y = 3; h = thin; }
      if (s.face === "B") { y = -thin; h = thin; }
      if (s.face === "R") { x = 3; w = thin; }
      if (s.face === "L") { x = -thin; w = thin; }
      return [`<rect x="${fmt(x + gap / 2)}" y="${fmt(y + gap / 2)}" width="${fmt(w - gap)}" height="${fmt(h - gap)}" rx="0.1" fill="${s.fill}"/>`];
    });
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" role="img" aria-label="${escapeAttr(label)}">` +
    `<g stroke="${STROKE}" stroke-width="${view === "full" ? 2 : 0.05}" stroke-linejoin="round">${shapes.join("")}</g></svg>`
  );
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
