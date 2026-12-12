import type { CSSProperties } from "react"

import {
  hubCartesianEmpty,
  hubCartesianFormatter,
  hubCartesianLayout,
  hubCartesianLegend,
  hubCartesianTable,
} from "../cartesian"
import type { HubCartesianChartProps } from "../cartesian"
import { HubCartesianAxes } from "../cartesian-axes"
import { HubChartFrame } from "../chart-frame"
import { HubChartTooltip } from "../chart-tooltip"
import { hubMarkerPath, useHubChartId } from "../geometry"
import { hubSeriesStyle } from "../palette"
import { useHubChartMarks } from "../use-chart-marks"
import { useHubChartWidth } from "../use-chart-width"

type Props = HubCartesianChartProps & {
  /**
   * Stacks each series on the ones before it to show how a total splits over time. Missing values
   * count as zero in the stack; the table still says "No data".
   */
  stacked?: boolean
}

interface Point {
  x: number
  y: number
  base: number
}

const POINT_INSET = 14

/** Shows volume over ordered categories. Stack it to show how a running total splits into parts. */
export function HubAreaChart({
  categories,
  series,
  valueFormat,
  locale,
  yAxisLabel,
  xAxisLabel,
  categoryLabel = "Category",
  height = 240,
  stacked = false,
  ...frameProps
}: Props) {
  const id = useHubChartId()
  const [canvasRef, width] = useHubChartWidth()
  const format = hubCartesianFormatter(valueFormat, locale)
  const styles = series.map((item, index) => hubSeriesStyle(index, item.hue))
  const grid = series.map((item) => categories.map((_, index) => item.values[index] != null))
  // In a stack, Up moves to the band drawn above, which is the next series.
  const { markProps, tooltip } = useHubChartMarks(grid, { upMovesToNextRow: stacked })
  const totals = categories.map((_, index) =>
    series.reduce((sum, item) => sum + Math.max(0, item.values[index] ?? 0), 0),
  )
  // Each series' lower and upper edge per category, computed before render output.
  const bands = series.map((item, row) =>
    categories.map((_, col) => {
      const value = item.values[col]
      if (!stacked) return { start: 0, end: value ?? null }
      const start = series
        .slice(0, row)
        .reduce((sum, other) => sum + Math.max(0, other.values[col] ?? 0), 0)
      return { start, end: start + Math.max(0, value ?? 0) }
    }),
  )
  const maxValue = stacked
    ? Math.max(0, ...totals)
    : Math.max(0, ...series.flatMap((item) => item.values.map((value) => value ?? 0)))
  const layout = hubCartesianLayout({
    width,
    height,
    categories,
    maxValue,
    format,
    yAxisLabel,
    xAxisLabel,
  })
  const span = layout.plotWidth - POINT_INSET * 2

  function xFor(index: number) {
    const offset = categories.length > 1 ? (span * index) / (categories.length - 1) : span / 2
    return layout.left + POINT_INSET + offset
  }
  function total(index: number) {
    return totals[index] ?? 0
  }

  // Unstacked areas break at missing values instead of drawing through the gap.
  function runs(row: number) {
    const result: Point[][] = []
    let run: Point[] = []
    for (const [col, band] of (bands[row] ?? []).entries()) {
      if (band.end == null) {
        if (run.length) result.push(run)
        run = []
      } else run.push({ x: xFor(col), y: layout.y(band.end), base: layout.y(band.start) })
    }
    if (run.length) result.push(run)
    return result
  }

  return (
    <HubChartFrame
      {...frameProps}
      id={id}
      empty={hubCartesianEmpty(categories, series)}
      skeleton="line"
      legend={series.length > 1 ? hubCartesianLegend(series, "area") : undefined}
      table={hubCartesianTable(
        categoryLabel,
        categories,
        series,
        format,
        stacked ? total : undefined,
      )}
    >
      <div ref={canvasRef} className="hub-chart__canvas">
        <svg
          className="hub-chart__svg"
          width={width}
          height={height}
          role="group"
          aria-roledescription={stacked ? "stacked area chart" : "area chart"}
          aria-labelledby={`${id}-title`}
        >
          <HubCartesianAxes
            layout={layout}
            categories={categories}
            xFor={xFor}
            format={format}
            yAxisLabel={yAxisLabel}
            xAxisLabel={xAxisLabel}
          />
          <g aria-hidden="true">
            {series.map((item, row) => {
              const style = styles[row] ?? hubSeriesStyle(row)

              return runs(row).map((run, runIndex) => {
                const top = run.map((point) => `${point.x},${point.y}`).join("L")
                const base = [...run]
                  .reverse()
                  .map((point) => `${point.x},${point.base}`)
                  .join("L")

                return (
                  <g
                    key={`${item.name}:${runIndex}`}
                    style={{ "--hub-series-color": style.color } as CSSProperties}
                  >
                    <path
                      className={`hub-chart__area-band${stacked ? " hub-chart__area-band--stacked" : ""}`}
                      d={`M${top}L${base}Z`}
                    />
                    <path className="hub-chart__line" d={`M${top}`} strokeDasharray={style.dash} />
                  </g>
                )
              })
            })}
          </g>
          {series.map((item, row) => {
            const style = styles[row] ?? hubSeriesStyle(row)

            return categories.map((category, col) => {
              const value = item.values[col]
              const band = bands[row]?.[col]
              if (value == null || band?.end == null) return null
              const x = xFor(col)
              const y = layout.y(band.end)
              const formatted = format(value)

              return (
                <g
                  key={`${row}:${col}`}
                  {...markProps(row, col, {
                    label: `${frameProps.title}, ${category}, ${item.name}: ${formatted}`,
                    x,
                    y: y - 6,
                    tooltip: {
                      heading: stacked ? `${category}, total ${format(total(col))}` : category,
                      rows: series.map((other, index) => ({
                        label: other.name,
                        value: format(other.values[col] ?? null),
                        style: styles[index],
                      })),
                    },
                  })}
                  style={{ "--hub-series-color": style.color } as CSSProperties}
                >
                  <circle className="hub-chart__hit-area" cx={x} cy={y} r="10" />
                  <path className="hub-chart__marker" d={hubMarkerPath(style.marker, x, y, 4)} />
                </g>
              )
            })
          })}
        </svg>
        <HubChartTooltip tooltip={tooltip} width={width} />
      </div>
    </HubChartFrame>
  )
}
