import { useId } from "react"
import type { CSSProperties } from "react"

import { Heading, Text } from "@primer/react-brand"

import { HubVisuallyHidden } from "../../hub-visually-hidden"
import { formatHubValue } from "../format"
import type { HubValueFormat } from "../format"
import { hubDataVizColor } from "../palette"
import type { HubDataVizHue } from "../palette"

import "../styles.css"

type Props = {
  label: string
  /** One short sentence of context, such as "Across all preview environments". */
  description?: string
  value: number
  max?: number
  /** Draws a tick on the dial and states the target in words. */
  target?: number
  valueFormat?: HubValueFormat
  locale?: string
  hue?: HubDataVizHue
  headingLevel?: 2 | 3 | 4 | 5 | 6
  loading?: boolean
  className?: string
}

const CX = 100
const CY = 100
const OUTER = 92
const INNER = 68

function point(radius: number, angle: number) {
  return `${CX + radius * Math.sin(angle)},${CY - radius * Math.cos(angle)}`
}

// A band of the half dial from `from` to `to`, each a share from 0 to 1, drawn left to right.
function bandPath(from: number, to: number) {
  const start = -Math.PI / 2 + Math.PI * from
  const end = -Math.PI / 2 + Math.PI * to
  const large = to - from > 1 ? 1 : 0

  return [
    `M${point(OUTER, start)}`,
    `A${OUTER},${OUTER} 0 ${large} 1 ${point(OUTER, end)}`,
    `L${point(INNER, end)}`,
    `A${INNER},${INNER} 0 ${large} 0 ${point(INNER, start)}`,
    "Z",
  ].join("")
}

/**
 * A half-circle dial for one value against a known maximum, such as capacity used or an SLA. Use
 * it sparingly on a dashboard; a progress meter is more compact and easier to compare.
 */
export function HubGauge({
  label,
  description,
  value,
  max = 100,
  target,
  valueFormat,
  locale,
  hue = "blue",
  headingLevel = 3,
  loading = false,
  className,
}: Props) {
  const labelId = useId()
  const descriptionId = useId()
  function format(amount: number) {
    return formatHubValue(amount, valueFormat, locale)
  }
  function ratio(amount: number) {
    return Math.min(1, Math.max(0, max > 0 ? amount / max : 0))
  }
  const share = formatHubValue(ratio(value), { style: "percent" }, locale)
  const valueText = `${format(value)} of ${format(max)} (${share})${
    target == null ? "" : `, target ${format(target)}`
  }`
  const targetAngle = target == null ? 0 : -Math.PI / 2 + Math.PI * ratio(target)

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      aria-describedby={description ? descriptionId : undefined}
      aria-busy={loading || undefined}
      className={`hub-data-viz hub-gauge${className ? ` ${className}` : ""}`}
      style={{ "--hub-series-color": hubDataVizColor(hue) } as CSSProperties}
    >
      <div className="hub-chart__heading">
        <Heading as={`h${headingLevel}`} size="6" id={labelId} className="hub-kpi-tile__label">
          {label}
        </Heading>
        {description ? (
          <Text as="p" size="200" variant="muted" id={descriptionId} className="hub-chart__summary">
            {description}
          </Text>
        ) : null}
      </div>
      {loading ? (
        <div className="hub-gauge__dial">
          <span role="status">
            <HubVisuallyHidden>Loading {label}</HubVisuallyHidden>
          </span>
          <svg className="hub-gauge__svg" viewBox="0 0 200 108" aria-hidden="true">
            <path className="hub-gauge__skeleton" d={bandPath(0, 1)} />
          </svg>
        </div>
      ) : (
        <>
          <div
            role="meter"
            aria-labelledby={labelId}
            aria-valuemin={0}
            aria-valuemax={max}
            aria-valuenow={value}
            aria-valuetext={valueText}
            className="hub-gauge__dial"
          >
            <svg className="hub-gauge__svg" viewBox="0 0 200 108" aria-hidden="true">
              <path className="hub-gauge__track" d={bandPath(0, 1)} />
              {ratio(value) > 0 ? (
                <path className="hub-gauge__fill" d={bandPath(0, ratio(value))} />
              ) : null}
              {target == null ? null : (
                <line
                  className="hub-gauge__target"
                  x1={CX + (INNER - 6) * Math.sin(targetAngle)}
                  y1={CY - (INNER - 6) * Math.cos(targetAngle)}
                  x2={CX + (OUTER + 6) * Math.sin(targetAngle)}
                  y2={CY - (OUTER + 6) * Math.cos(targetAngle)}
                />
              )}
            </svg>
            <span className="hub-gauge__readout" aria-hidden="true">
              <span className="hub-gauge__value">{format(value)}</span>
              <span className="hub-gauge__max">of {format(max)}</span>
            </span>
          </div>
          {target == null ? null : (
            <span className="hub-meter__note" aria-hidden="true">
              Target {format(target)} ·{" "}
              {value >= target ? "Met" : `${format(target - value)} to go`}
            </span>
          )}
        </>
      )}
    </div>
  )
}
