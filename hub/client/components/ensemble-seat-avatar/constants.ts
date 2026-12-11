import type { EnsembleSeatId } from "@utils/ensemble-session/types"

interface SeatMark {
  /** Primer emphasis background, shared with the four-circle mark on the start page. */
  background: string
  discipline: string
  /** Pixel glyph on the same 64-unit grid as Hub's placeholder avatar. */
  glyph: string
}

/** Builds a checkerboard path, Loom's weave. */
function weave() {
  const cells: string[] = []
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      if ((row + column) % 2 === 0) cells.push(`M${16 + column * 8} ${16 + row * 8}h8v8h-8z`)
    }
  }
  return cells.join("")
}

export const ensembleSeatMarks: Record<EnsembleSeatId, SeatMark> = {
  // Frames the work: four corner brackets around one point of focus.
  product: {
    background: "var(--bgColor-accent-emphasis)",
    discipline: "Strategy",
    glyph:
      "M14 14h12v4h-8v8h-4zM38 14h12v12h-4v-8h-8zM14 38h4v8h8v4H14zM46 38h4v12H38v-4h8zM28 28h8v8h-8z",
  },
  // Builds the baseline: blocks stacked into a working structure.
  forge: {
    background: "var(--bgColor-severe-emphasis)",
    discipline: "Engineering",
    glyph: "M28 14h8v8h-8zM20 26h24v8H20zM14 38h36v12H14z",
  },
  // Weaves presentation: an even warp and weft.
  loom: {
    background: "var(--bgColor-done-emphasis)",
    discipline: "Experience design",
    glyph: weave(),
  },
  // Carries the customer's voice: a signal and its returning rings.
  echo: {
    background: "var(--bgColor-success-emphasis)",
    discipline: "Customer experience",
    glyph:
      "M28 28h8v8h-8zM20 20h24v4H24v16h20v4H20zM40 24h4v16h-4zM12 12h40v4H16v32h36v4H12zM48 16h4v32h-4z",
  },
}
