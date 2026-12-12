/**
 * Categorical series styles. Fills are flat colours from Primer's data visualization tokens. Each
 * series also gets a marker shape and a line dash for line charts, and every chart names its marks,
 * labels its legend in words, and offers a table, so no reading depends on colour alone. The colour
 * order alternates warm and cool hues so neighbouring series stay distinguishable for common
 * colour-vision deficiencies.
 */
export const HUB_DATA_VIZ_HUES = [
  "blue",
  "orange",
  "purple",
  "teal",
  "pink",
  "yellow",
  "green",
  "red",
  "coral",
  "gray",
] as const

export type HubDataVizHue = (typeof HUB_DATA_VIZ_HUES)[number]

export type HubDataVizMarker =
  "circle" | "square" | "triangle" | "diamond" | "triangle-down" | "cross"

export interface HubDataVizSeriesStyle {
  hue: HubDataVizHue
  color: string
  marker: HubDataVizMarker
  dash: string | undefined
}

const CATEGORICAL_ORDER: readonly HubDataVizHue[] = [
  "blue",
  "orange",
  "purple",
  "teal",
  "pink",
  "yellow",
  "green",
  "gray",
]
const MARKERS: readonly HubDataVizMarker[] = [
  "circle",
  "square",
  "triangle",
  "diamond",
  "triangle-down",
  "cross",
]
const DASHES: readonly (string | undefined)[] = [undefined, "6 3", "2 3", "8 3 2 3"]

export function hubDataVizColor(hue: HubDataVizHue) {
  return `var(--hub-data-${hue})`
}

/** Returns the style for the series at `index`; `hue` overrides only the colour. */
export function hubSeriesStyle(index: number, hue?: HubDataVizHue): HubDataVizSeriesStyle {
  const resolvedHue = hue ?? CATEGORICAL_ORDER[index % CATEGORICAL_ORDER.length] ?? "blue"

  return {
    hue: resolvedHue,
    color: hubDataVizColor(resolvedHue),
    marker: MARKERS[index % MARKERS.length] ?? "circle",
    dash: DASHES[index % DASHES.length],
  }
}
