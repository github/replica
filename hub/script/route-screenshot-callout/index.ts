type Rectangle = { x: number; y: number; width: number; height: number }

function coordinate(value: number) {
  const rounded = Math.round(value * 100) / 100
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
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

  const center = { x: label.x + label.width / 2, y: label.y + label.height / 2 }
  const targetCenter = {
    x: target.x + target.width / 2,
    y: target.y + target.height / 2,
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
  const targetIsLeft = targetCenter.x < center.x
  const targetIsAbove = targetCenter.y < center.y
  // Attach away from the label's rounded corners, and prefer a straight line when the
  // label and target share a row or column.
  const corner = 8
  const crossStart = horizontalArrow
    ? Math.max(label.y + corner, target.y)
    : Math.max(label.x + corner, target.x)
  const crossEnd = horizontalArrow
    ? Math.min(label.y + label.height - corner, target.y + target.height)
    : Math.min(label.x + label.width - corner, target.x + target.width)
  const aligned = crossStart <= crossEnd
  const cross = aligned
    ? clamp(horizontalArrow ? center.y : center.x, crossStart, crossEnd)
    : horizontalArrow
      ? center.y
      : center.x
  const start = horizontalArrow
    ? {
        x: targetIsLeft ? label.x : label.x + label.width,
        y: cross,
      }
    : {
        x: cross,
        y: targetIsAbove ? label.y : label.y + label.height,
      }
  const endpoint = horizontalArrow
    ? {
        x: targetIsLeft ? target.x + target.width : target.x,
        y: clamp(cross, target.y, target.y + target.height),
      }
    : {
        x: clamp(cross, target.x, target.x + target.width),
        y: targetIsAbove ? target.y + target.height : target.y,
      }
  const elbow = horizontalArrow ? { x: start.x, y: endpoint.y } : { x: endpoint.x, y: start.y }
  const firstLength = Math.hypot(elbow.x - start.x, elbow.y - start.y)
  const secondLength = Math.hypot(endpoint.x - elbow.x, endpoint.y - elbow.y)
  const turns = firstLength > 0 && secondLength > 0 ? 1 : 0
  const directionLength = turns
    ? secondLength
    : Math.hypot(endpoint.x - start.x, endpoint.y - start.y)
  if (directionLength === 0) throw new Error("The callout target must be separate from its label.")

  const direction = {
    x: turns ? (endpoint.x - elbow.x) / secondLength : (endpoint.x - start.x) / directionLength,
    y: turns ? (endpoint.y - elbow.y) / secondLength : (endpoint.y - start.y) / directionLength,
  }
  const arrowLength = Math.min(8, directionLength * 0.65)
  const radius = turns
    ? Math.min(10, firstLength / 2, secondLength / 2, Math.max(0, secondLength - arrowLength - 1))
    : 0
  const base = {
    x: endpoint.x - direction.x * arrowLength,
    y: endpoint.y - direction.y * arrowLength,
  }
  const path = [`M ${coordinate(start.x)} ${coordinate(start.y)}`]
  if (radius > 0) {
    const fromElbow = {
      x: (start.x - elbow.x) / firstLength,
      y: (start.y - elbow.y) / firstLength,
    }
    path.push(
      `L ${coordinate(elbow.x + fromElbow.x * radius)} ${coordinate(elbow.y + fromElbow.y * radius)}`,
      `Q ${coordinate(elbow.x)} ${coordinate(elbow.y)} ${coordinate(elbow.x + direction.x * radius)} ${coordinate(elbow.y + direction.y * radius)}`,
    )
  } else if (turns) {
    path.push(`L ${coordinate(elbow.x)} ${coordinate(elbow.y)}`)
  }
  path.push(`L ${coordinate(base.x)} ${coordinate(base.y)}`)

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
    arrowhead: `M ${coordinate(endpoint.x)} ${coordinate(endpoint.y)} L ${coordinate(wingA.x)} ${coordinate(wingA.y)} L ${coordinate(wingB.x)} ${coordinate(wingB.y)} Z`,
    direction:
      Math.abs(direction.x) > 0
        ? direction.x > 0
          ? "right"
          : "left"
        : direction.y > 0
          ? "down"
          : "up",
    turns,
  } as const
}
