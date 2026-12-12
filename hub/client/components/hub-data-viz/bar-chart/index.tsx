import type { CSSProperties } from "react"

import {
  hubCartesianEmpty,
  hubCartesianFormatter,
  hubCartesianLayout,
  hubCartesianLegend,
  hubCartesianTable,
  hubHorizontalLayout,
} from "../cartesian"
import type { HubCartesianChartProps } from "../cartesian"
import { HubCartesianAxes, HubHorizontalAxes } from "../cartesian-axes"
import { HubChartFrame } from "../chart-frame"
import { HubChartTooltip } from "../chart-tooltip"
import { useHubChartId } from "../geometry"
import { hubSeriesStyle } from "../palette"
import { useHubChartMarks } from "../use-chart-marks"
import { useHubChartWidth } from "../use-chart-width"

type Props = HubCartesianChartProps & {
  /**
   * Horizontal bars suit long category names or many categories. In a horizontal chart, Up and
   * Down move between categories and Left and Right move between series.
   */
  orientation?: "vertical" | "horizontal"
}

/** Compares values across categories. Several series render as grouped bars. */
export function HubBarChart({
  categories,
  series,
  valueFormat,
  locale,
  yAxisLabel,
  xAxisLabel,
  categoryLabel = "Category",
  height = 240,
  orientation = "vertical",
  ...frameProps
}: Props) {
  const id = useHubChartId()
  const [canvasRef, width] = useHubChartWidth()
  const format = hubCartesianFormatter(valueFormat, locale)
  const styles = series.map((item, index) => hubSeriesStyle(index, item.hue))
  const horizontal = orientation === "horizontal"
  // Horizontal charts read top to bottom by category, so their rows are categories.
  const grid = horizontal
    ? categories.map((_, index) => series.map((item) => item.values[index] != null))
    : series.map((item) => categories.map((_, index) => item.values[index] != null))
  const { markProps, tooltip } = useHubChartMarks(grid)
  const maxValue = Math.max(0, ...series.flatMap((item) => item.values.map((value) => value ?? 0)))
  const roleDescription = series.length > 1 ? "grouped bar chart" : "bar chart"
  const frame = {
    ...frameProps,
    id,
    empty: hubCartesianEmpty(categories, series),
    skeleton: "bars" as const,
    legend: series.length > 1 ? hubCartesianLegend(series, "area") : undefined,
    table: hubCartesianTable(categoryLabel, categories, series, format),
  }

  if (horizontal) {
    const hLayout = hubHorizontalLayout({ width, categories, maxValue, format, xAxisLabel })
    const barHeight = Math.min(24, (hLayout.bandHeight * 0.72) / Math.max(1, series.length))
    const start = hLayout.x(0)

    return (
      <HubChartFrame {...frame}>
        <div ref={canvasRef} className="hub-chart__canvas">
          <svg
            className="hub-chart__svg"
            width={width}
            height={hLayout.height}
            role="group"
            aria-roledescription={roleDescription}
            aria-labelledby={`${id}-title`}
          >
            <HubHorizontalAxes
              layout={hLayout}
              categories={categories}
              format={format}
              xAxisLabel={xAxisLabel}
            />
            {categories.map((category, row) =>
              series.map((item, col) => {
                const value = item.values[row]
                if (value == null) return null
                const style = styles[col] ?? hubSeriesStyle(col)
                const end = Math.max(hLayout.x(value), start + 1)
                const middle = hLayout.top + hLayout.bandHeight * (row + 0.5)
                const y = middle - (barHeight * series.length) / 2 + barHeight * col
                const formatted = format(value)

                return (
                  <g
                    key={`${row}:${col}`}
                    {...markProps(row, col, {
                      label: `${frameProps.title}, ${category}, ${item.name}: ${formatted}`,
                      x: end,
                      y,
                      tooltip: {
                        heading: category,
                        rows: [{ label: item.name, value: formatted, style }],
                      },
                    })}
                    style={{ "--hub-series-color": style.color } as CSSProperties}
                  >
                    <rect
                      className="hub-chart__bar"
                      x={start}
                      y={y + 1}
                      width={end - start}
                      height={Math.max(1, barHeight - 2)}
                    />
                  </g>
                )
              }),
            )}
          </svg>
          <HubChartTooltip tooltip={tooltip} width={width} />
        </div>
      </HubChartFrame>
    )
  }

  const layout = hubCartesianLayout({
    width,
    height,
    categories,
    maxValue,
    format,
    yAxisLabel,
    xAxisLabel,
  })
  const band = layout.plotWidth / Math.max(1, categories.length)
  const barWidth = Math.min(48, (band * 0.72) / Math.max(1, series.length))
  const baseline = layout.y(0)

  function center(index: number) {
    return layout.left + band * (index + 0.5)
  }

  return (
    <HubChartFrame {...frame}>
      <div ref={canvasRef} className="hub-chart__canvas">
        <svg
          className="hub-chart__svg"
          width={width}
          height={height}
          role="group"
          aria-roledescription={roleDescription}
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
          {series.map((item, row) => {
            const style = styles[row] ?? hubSeriesStyle(row)

            return categories.map((category, col) => {
              const value = item.values[col]
              if (value == null) return null
              const top = Math.min(layout.y(value), baseline - 1)
              const x = center(col) - (barWidth * series.length) / 2 + barWidth * row
              const formatted = format(value)

              return (
                <g
                  key={`${row}:${col}`}
                  {...markProps(row, col, {
                    label: `${frameProps.title}, ${category}, ${item.name}: ${formatted}`,
                    x: x + barWidth / 2,
                    y: top,
                    tooltip: {
                      heading: category,
                      rows: [{ label: item.name, value: formatted, style }],
                    },
                  })}
                  style={{ "--hub-series-color": style.color } as CSSProperties}
                >
                  <rect
                    className="hub-chart__bar"
                    x={x + 1}
                    y={top}
                    width={Math.max(1, barWidth - 2)}
                    height={baseline - top}
                  />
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
