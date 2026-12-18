type Rectangle = { x: number; y: number; width: number; height: number }
type Point = { x: number; y: number }

function coordinate(value: number) {
  const rounded = Math.round(value * 100) / 100
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function distance(from: Point, to: Point) {
  return Math.hypot(to.x - from.x, to.y - from.y)
}

function toward(from: Point, to: Point, length: number) {
  const scale = length / distance(from, to)
  return { x: from.x + (to.x - from.x) * scale, y: from.y + (to.y - from.y) * scale }
}

function coordinates(point: Point) {
  return `${coordinate(point.x)} ${coordinate(point.y)}`
}

export function routeScreenshotCallout(label: Rectangle, target: Rectangle) {
  if (
    ![
      label.x,
      label.y,
      label.width,
      label.height,
      target.x,
      target.y,
      target.width,
      target.height,
    ].every(Number.isFinite) ||
    label.width <= 0 ||
    label.height <= 0 ||
    target.width <= 0 ||
    target.height <= 0
  ) {
    throw new Error("Callout coordinates and dimensions must be finite and positive.")
  }
  if (
    label.x < target.x + target.width &&
    label.x + label.width > target.x &&
    label.y < target.y + target.height &&
    label.y + label.height > target.y
  ) {
    throw new Error("The callout target cannot overlap its label.")
  }

  const horizontalGap = Math.max(
    0,
    target.x - (label.x + label.width),
    label.x - (target.x + target.width),
  )
  const verticalGap = Math.max(
    0,
    target.y - (label.y + label.height),
    label.y - (target.y + target.height),
  )
  const horizontalArrow = horizontalGap >= verticalGap
  function point(main: number, cross: number): Point {
    return horizontalArrow ? { x: main, y: cross } : { x: cross, y: main }
  }
  const mainSize = horizontalArrow ? label.width : label.height
  const labelMain = horizontalArrow ? label.x : label.y
  const targetMain = horizontalArrow ? target.x : target.y
  const targetBefore = targetMain < labelMain
  const startMain = targetBefore ? labelMain : labelMain + mainSize
  const endMain = targetBefore
    ? targetMain + (horizontalArrow ? target.width : target.height)
    : targetMain
  const labelCross = horizontalArrow ? label.y : label.x
  const crossSize = horizontalArrow ? label.height : label.width
  const crossCenter = labelCross + crossSize / 2
  const labelCrossEnd = labelCross + crossSize
  const targetCross = horizontalArrow ? target.y : target.x
  const targetCrossEnd = targetCross + (horizontalArrow ? target.height : target.width)
  const corner = Math.min(8, crossSize / 2)
  const crossStart = Math.max(labelCross + corner, targetCross)
  const crossEnd = Math.min(labelCrossEnd - corner, targetCrossEnd)
  const aligned = crossStart <= crossEnd
  const endCross = aligned
    ? clamp(crossCenter, crossStart, crossEnd)
    : clamp(crossCenter, targetCross, targetCrossEnd)
  let start = point(startMain, aligned ? endCross : crossCenter)
  let endpoint = point(endMain, endCross)
  let elbow: Point | undefined
  if (!aligned) {
    const targetBeforeCross = endCross < crossCenter
    const exitCross = targetBeforeCross ? labelCross : labelCrossEnd
    if (targetBeforeCross ? endCross < exitCross : endCross > exitCross) {
      const exitMain = labelMain + mainSize / 2
      start = point(exitMain, exitCross)
      elbow = point(exitMain, endCross)
    } else {
      // Approach the adjacent target edge instead of following the label's rounded corner.
      const targetMainCenter = targetMain + (horizontalArrow ? target.width : target.height) / 2
      elbow = point(targetMainCenter, crossCenter)
      endpoint = point(targetMainCenter, endCross)
    }
  }
  const last = elbow ?? start
  const directionLength = distance(last, endpoint)
  if (directionLength === 0) throw new Error("The callout target must be separate from its label.")

  const direction = {
    x: (endpoint.x - last.x) / directionLength,
    y: (endpoint.y - last.y) / directionLength,
  }
  const arrowLength = Math.min(8, directionLength * 0.65)
  const base = toward(endpoint, last, arrowLength)
  const path = [`M ${coordinates(start)}`]
  if (elbow) {
    const radius = Math.min(
      10,
      distance(start, elbow) / 2,
      directionLength / 2,
      Math.max(0, directionLength - arrowLength - 1),
    )
    if (radius > 0) {
      path.push(
        `L ${coordinates(toward(elbow, start, radius))}`,
        `Q ${coordinates(elbow)} ${coordinates(toward(elbow, endpoint, radius))}`,
      )
    } else {
      path.push(`L ${coordinates(elbow)}`)
    }
  }
  path.push(`L ${coordinates(base)}`)

  const perpendicular = { x: -direction.y, y: direction.x }
  const halfWidth = 4
  const wingA = {
    x: base.x + perpendicular.x * halfWidth,
    y: base.y + perpendicular.y * halfWidth,
  }
  const wingB = {
    x: base.x - perpendicular.x * halfWidth,
    y: base.y - perpendicular.y * halfWidth,
  }
  return {
    path: path.join(" "),
    arrowhead: `M ${coordinates(endpoint)} L ${coordinates(wingA)} L ${coordinates(wingB)} Z`,
    direction:
      Math.abs(direction.x) > 0
        ? direction.x > 0
          ? "right"
          : "left"
        : direction.y > 0
          ? "down"
          : "up",
    turns: elbow ? 1 : 0,
  } as const
}
