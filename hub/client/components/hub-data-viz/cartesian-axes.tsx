import type { HubCartesianLayout, HubHorizontalLayout } from "./cartesian"

export function HubCartesianAxes({
  layout,
  categories,
  xFor,
  format,
  yAxisLabel,
  xAxisLabel,
}: {
  layout: HubCartesianLayout
  categories: readonly string[]
  xFor: (index: number) => number
  format: (value: number) => string
  yAxisLabel?: string
  xAxisLabel?: string
}) {
  const { left, top, plotWidth, plotHeight, ticks, labelStep, y } = layout
  const baseline = top + plotHeight

  return (
    <g aria-hidden="true">
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            className={tick === 0 ? "hub-chart__baseline" : "hub-chart__gridline"}
            x1={left}
            x2={left + plotWidth}
            y1={y(tick)}
            y2={y(tick)}
          />
          <text className="hub-chart__tick" x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end">
            {format(tick)}
          </text>
        </g>
      ))}
      {categories.map((category, index) =>
        index % labelStep === 0 ? (
          <text
            key={category}
            className="hub-chart__tick"
            x={xFor(index)}
            y={baseline + 18}
            textAnchor="middle"
          >
            {category}
          </text>
        ) : null,
      )}
      {yAxisLabel ? (
        <text
          className="hub-chart__axis-label"
          transform={`translate(12 ${top + plotHeight / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          {yAxisLabel}
        </text>
      ) : null}
      {xAxisLabel ? (
        <text
          className="hub-chart__axis-label"
          x={left + plotWidth / 2}
          y={layout.height - 4}
          textAnchor="middle"
        >
          {xAxisLabel}
        </text>
      ) : null}
    </g>
  )
}

function truncate(label: string, length: number) {
  return label.length > length ? `${label.slice(0, length - 1)}…` : label
}

/** Axes for horizontal bars. Category names that do not fit are shortened; marks keep the full name. */
export function HubHorizontalAxes({
  layout,
  categories,
  format,
  xAxisLabel,
}: {
  layout: HubHorizontalLayout
  categories: readonly string[]
  format: (value: number) => string
  xAxisLabel?: string
}) {
  const { left, top, plotWidth, plotHeight, bandHeight, ticks, tickStep, x } = layout
  const bottom = top + plotHeight

  return (
    <g aria-hidden="true">
      {ticks.map((tick, index) => (
        <g key={tick}>
          <line
            className={tick === 0 ? "hub-chart__baseline" : "hub-chart__gridline"}
            x1={x(tick)}
            x2={x(tick)}
            y1={top}
            y2={bottom}
          />
          {index % tickStep === 0 ? (
            <text className="hub-chart__tick" x={x(tick)} y={bottom + 18} textAnchor="middle">
              {format(tick)}
            </text>
          ) : null}
        </g>
      ))}
      {categories.map((category, index) => (
        <text
          key={category}
          className="hub-chart__tick"
          x={left - 8}
          y={top + bandHeight * (index + 0.5)}
          dy="0.32em"
          textAnchor="end"
        >
          {truncate(category, layout.maxLabelLength)}
        </text>
      ))}
      {xAxisLabel ? (
        <text
          className="hub-chart__axis-label"
          x={left + plotWidth / 2}
          y={layout.height - 4}
          textAnchor="middle"
        >
          {xAxisLabel}
        </text>
      ) : null}
    </g>
  )
}
