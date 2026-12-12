import type { ComponentProps } from "react"

import { HubBarChart } from "../bar-chart"

type Props = ComponentProps<typeof HubBarChart>

/**
 * Compares two to four series side by side within each category, such as comments and approvals
 * per prototype. It shares the bar chart's renderer, keyboard model, and table view. Bars in a
 * group are separated by a gap, and the legend and each bar's label name the series.
 */
export function HubGroupedBarChart(props: Props) {
  return <HubBarChart {...props} />
}
