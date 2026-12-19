import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { BuildStateLabel } from "."
import type { BuildState } from "./types"

describe("BuildStateLabel()", () => {
  it.each<[BuildState, string, string | null]>([
    ["queued", "Queued", null],
    ["running", "Running", ".build-state-label__spinner"],
    ["failed", "Failed", "svg"],
    ["successful", "Ready to review", null],
    ["superseded", "Superseded", null],
  ])("shows the %s label with only its decorative state icon", (state, label, icon) => {
    const { container } = render(<BuildStateLabel state={state} label={label} />)

    expect(screen.getByText(label)).toBeVisible()
    const visual = container.querySelector(".build-state-label__spinner, svg")
    if (icon) {
      expect(visual).not.toBeNull()
      expect(visual).toBe(container.querySelector(icon))
      expect(visual?.closest('[aria-hidden="true"]')).not.toBeNull()
    } else {
      expect(visual).toBeNull()
    }
  })
})
