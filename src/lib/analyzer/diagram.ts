// Our own SVG case diagrams (see "Layer 1" in docs/design-spec.md).
//
// The view is from above, with green in front (at the bottom) and yellow on top.
// The side faces are folded out around U: the "last-layer" view shows only
// their top row; the "full" view shows all three rows, which covers every
// piece in the first two layers (D itself is never needed, because F2L algs
// preserve the cross).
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

export type View = "full" | "last-layer";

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

export function renderDiagram(state: CubeState, mask: Mask, view: View, label: string): string {
  const depth = view === "full" ? 3 : 1;
  const thin = view === "last-layer" ? 0.4 : 1; // side stickers drawn thinner in LL view
  const gap = 0.08;
  const pad = 0.1;
  const faceGap = view === "full" ? 0.25 : 0; // space between U and the folded-out faces
  const side = view === "full" ? 3 + faceGap : thin;
  const min = -side;
  const size = 3 + 2 * side;
  const rects: string[] = [];
  for (const s of stickers(state, mask)) {
    if (s.face === "D" || (s.face !== "U" && s.row >= depth)) continue;
    const cell = cellOf(s.face, s.row, s.col);
    if (!cell) continue;
    let [x, y] = cell;
    let w = 1, h = 1;
    if (view === "last-layer" && s.face !== "U") {
      // Squash the single side row toward U.
      if (s.face === "F") { y = 3; h = thin; }
      if (s.face === "B") { y = -thin; h = thin; }
      if (s.face === "R") { x = 3; w = thin; }
      if (s.face === "L") { x = -thin; w = thin; }
    } else if (faceGap) {
      if (s.face === "F") y += faceGap;
      if (s.face === "B") y -= faceGap;
      if (s.face === "R") x += faceGap;
      if (s.face === "L") x -= faceGap;
    }
    rects.push(
      `<rect x="${fmt(x + gap / 2)}" y="${fmt(y + gap / 2)}" width="${fmt(w - gap)}" height="${fmt(h - gap)}" rx="0.1" fill="${s.fill}"/>`,
    );
  }
  const vb = `${fmt(min - pad)} ${fmt(min - pad)} ${fmt(size + 2 * pad)} ${fmt(size + 2 * pad)}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" role="img" aria-label="${escapeAttr(label)}">` +
    `<g stroke="${STROKE}" stroke-width="0.05">${rects.join("")}</g></svg>`
  );
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
