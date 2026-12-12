import type { HubChartCommonProps, HubChartLegendItem, HubChartTable } from "./chart-frame"
import { formatHubValue, hubHasValues, hubNiceTicks } from "./format"
import type { HubValueFormat } from "./format"
import { hubSeriesStyle } from "./palette"
import type { HubDataVizHue } from "./palette"

export interface HubChartSeries {
  name: string
  /** One value per category; `null` marks a missing value. */
  values: readonly (number | null)[]
  /** Overrides the categorical colour, for example green for "Succeeded". */
  hue?: HubDataVizHue
}

export interface HubCartesianChartProps extends HubChartCommonProps {
  categories: readonly string[]
  series: readonly HubChartSeries[]
  valueFormat?: HubValueFormat
  locale?: string
  yAxisLabel?: string
  xAxisLabel?: string
  /** Header for the category column in the table view. */
  categoryLabel?: string
  height?: number
}

const CHARACTER_WIDTH = 7
const MIN_LABEL_SPACING = 64

export function hubCartesianLayout({
  width,
  height,
  categories,
  maxValue,
  format,
  yAxisLabel,
  xAxisLabel,
}: {
  width: number
  height: number
  categories: readonly string[]
  maxValue: number
  format: (value: number) => string
  yAxisLabel?: string
  xAxisLabel?: string
}) {
  const ticks = hubNiceTicks(maxValue)
  const tickLabelWidth = Math.max(...ticks.map((tick) => format(tick).length)) * CHARACTER_WIDTH
  const left = (yAxisLabel ? 20 : 0) + tickLabelWidth + 10
  const top = 20
  const bottom = 26 + (xAxisLabel ? 20 : 0)
  const plotWidth = Math.max(40, width - left - 12)
  const plotHeight = Math.max(40, height - top - bottom)
  // Thin out category labels so the longest one never overlaps its neighbour.
  const labelSpacing = Math.max(
    MIN_LABEL_SPACING,
    Math.max(0, ...categories.map((category) => category.length)) * CHARACTER_WIDTH + 16,
  )
  const domainMax = ticks[ticks.length - 1] ?? 1

  function y(value: number) {
    return top + plotHeight - (value / domainMax) * plotHeight
  }

  return {
    width,
    height,
    left,
    top,
    plotWidth,
    plotHeight,
    ticks,
    labelStep: Math.max(1, Math.ceil((categories.length * labelSpacing) / plotWidth)),
    y,
  }
}

export type HubCartesianLayout = ReturnType<typeof hubCartesianLayout>

export function hubCartesianFormatter(valueFormat?: HubValueFormat, locale?: string) {
  return function format(value: number | null | undefined) {
    return formatHubValue(value, valueFormat, locale)
  }
}

export function hubCartesianTable(
  categoryLabel: string,
  categories: readonly string[],
  series: readonly HubChartSeries[],
  format: (value: number | null) => string,
  total?: (index: number) => number,
): HubChartTable {
  return {
    columns: [categoryLabel, ...series.map((item) => item.name), ...(total ? ["Total"] : [])],
    rows: categories.map((category, index) => [
      category,
      ...series.map((item) => format(item.values[index] ?? null)),
      ...(total ? [format(total(index))] : []),
    ]),
  }
}

export function hubCartesianLegend(
  series: readonly HubChartSeries[],
  kind: "area" | "line",
): HubChartLegendItem[] {
  return series.map((item, index) => ({
    label: item.name,
    style: hubSeriesStyle(index, item.hue),
    kind,
  }))
}

export function hubCartesianEmpty(
  categories: readonly string[],
  series: readonly HubChartSeries[],
) {
  return categories.length === 0 || !series.some((item) => hubHasValues(item.values))
}

/**
 * Layout for horizontal bars: categories run down the left edge and values along the bottom, so
 * long category names stay readable without rotation.
 */
export function hubHorizontalLayout({
  width,
  categories,
  maxValue,
  format,
  xAxisLabel,
  bandHeight = 36,
}: {
  width: number
  categories: readonly string[]
  maxValue: number
  format: (value: number) => string
  xAxisLabel?: string
  bandHeight?: number
}) {
  const ticks = hubNiceTicks(maxValue)
  const longest = Math.max(0, ...categories.map((category) => category.length))
  const left = Math.min(Math.round(width * 0.4), longest * CHARACTER_WIDTH + 12)
  const lastTickWidth = format(ticks[ticks.length - 1] ?? 0).length * CHARACTER_WIDTH
  const right = Math.max(12, Math.ceil(lastTickWidth / 2) + 4)
  const top = 8
  const plotWidth = Math.max(40, width - left - right)
  const plotHeight = Math.max(bandHeight, categories.length * bandHeight)
  const bottom = 26 + (xAxisLabel ? 20 : 0)
  const domainMax = ticks[ticks.length - 1] ?? 1
  // Thin out value labels so neighbouring ticks never overlap.
  const tickSpacing = Math.max(...ticks.map((tick) => format(tick).length)) * CHARACTER_WIDTH + 16
  const tickStep = Math.max(1, Math.ceil(((ticks.length - 1) * tickSpacing) / plotWidth))

  function x(value: number) {
    return left + (value / domainMax) * plotWidth
  }

  return {
    width,
    height: top + plotHeight + bottom,
    left,
    top,
    plotWidth,
    plotHeight,
    bandHeight,
    ticks,
    tickStep,
    maxLabelLength: Math.max(4, Math.floor((left - 12) / CHARACTER_WIDTH)),
    x,
  }
}

export type HubHorizontalLayout = ReturnType<typeof hubHorizontalLayout>
