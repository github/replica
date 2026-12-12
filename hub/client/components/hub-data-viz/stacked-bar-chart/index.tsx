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
import { useHubChartId } from "../geometry"
import { hubSeriesStyle } from "../palette"
import { useHubChartMarks } from "../use-chart-marks"
import { useHubChartWidth } from "../use-chart-width"

/** Shows how each category's total splits into parts. The first series sits on the baseline. */
export function HubStackedBarChart({
  categories,
  series,
  valueFormat,
  locale,
  yAxisLabel,
  xAxisLabel,
  categoryLabel = "Category",
  height = 240,
  ...frameProps
}: HubCartesianChartProps) {
  const id = useHubChartId()
  const [canvasRef, width] = useHubChartWidth()
  const format = hubCartesianFormatter(valueFormat, locale)
  const styles = series.map((item, index) => hubSeriesStyle(index, item.hue))
  const grid = series.map((item) => categories.map((_, index) => item.values[index] != null))
  // Up moves to the segment drawn above, which is the next series.
  const { markProps, tooltip } = useHubChartMarks(grid, { upMovesToNextRow: true })
  const totals = categories.map((_, index) =>
    series.reduce((sum, item) => sum + Math.max(0, item.values[index] ?? 0), 0),
  )
  // Each segment's lower and upper running totals, computed before render output.
  const stacks = categories.map((_, col) => {
    let running = 0
    return series.map((item) => {
      const start = running
      running += Math.max(0, item.values[col] ?? 0)
      return { start, end: running }
    })
  })
  const layout = hubCartesianLayout({
    width,
    height,
    categories,
    maxValue: Math.max(0, ...totals),
    format,
    yAxisLabel,
    xAxisLabel,
  })
  const band = layout.plotWidth / Math.max(1, categories.length)
  const barWidth = Math.min(56, band * 0.6)

  function center(index: number) {
    return layout.left + band * (index + 0.5)
  }
  function total(index: number) {
    return totals[index] ?? 0
  }

  return (
    <HubChartFrame
      {...frameProps}
      id={id}
      empty={hubCartesianEmpty(categories, series)}
      skeleton="bars"
      legend={hubCartesianLegend(series, "area")}
      table={hubCartesianTable(categoryLabel, categories, series, format, total)}
    >
      <div ref={canvasRef} className="hub-chart__canvas">
        <svg
          className="hub-chart__svg"
          width={width}
          height={height}
          role="group"
          aria-roledescription="stacked bar chart"
          aria-labelledby={`${id}-title`}
        >
          <HubCartesianAxes
            layout={layout}
            categories={categories}
            xFor={center}
            format={format}
            yAxisLabel={yAxisLabel}
            xAxisLabel={xAxisLabel}
          />
          {categories.map((category, col) => (
            <g key={category}>
              {series.map((item, row) => {
                const value = item.values[col]
                const segment = stacks[col]?.[row]
                if (value == null || !segment) return null
                const style = styles[row] ?? hubSeriesStyle(row)
                const top = layout.y(segment.end)
                const formatted = format(value)

                return (
                  <g
                    key={item.name}
                    {...markProps(row, col, {
                      label: `${frameProps.title}, ${category}, ${item.name}: ${formatted}`,
                      x: center(col),
                      y: top,
                      tooltip: {
                        heading: `${category}, total ${format(total(col))}`,
                        rows: [{ label: item.name, value: formatted, style }],
                      },
                    })}
                    style={{ "--hub-series-color": style.color } as CSSProperties}
                  >
                    <rect
                      className="hub-chart__bar"
                      x={center(col) - barWidth / 2}
                      y={top}
                      width={barWidth}
                      height={Math.max(0, layout.y(segment.start) - top)}
                    />
                  </g>
                )
              })}
              {band >= 40 ? (
                <text
                  className="hub-chart__value-label"
                  x={center(col)}
                  y={layout.y(total(col)) - 6}
                  textAnchor="middle"
                  aria-hidden="true"
                >
                  {format(total(col))}
                </text>
              ) : null}
            </g>
          ))}
        </svg>
        <HubChartTooltip tooltip={tooltip} width={width} />
      </div>
    </HubChartFrame>
  )
}
