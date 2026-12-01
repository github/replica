import { describe, expect, it, vi } from "vitest"

import type { PublicShareChoice, WizardUI } from "../types.ts"
import { askPublicShare } from "./index.ts"

const generatedHost = "sample-hub.example.eastus2.azurecontainerapps.io"
const customHost = "replica.coreai.design"

// Answers each select with the given value, or the first (default) option, and each text in order.
function fakeUI({ selects = [], texts = [] }: { selects?: string[]; texts?: string[] }) {
  return {
    cloud: vi.fn(async () => "azure" as const),
    select: vi.fn(async (_: string, options: { value: string }[]) => selects.shift() ?? options[0]!.value),
    text: vi.fn(async (_message: string, initial?: string) => texts.shift() ?? initial ?? ""),
    confirm: vi.fn(),
    wait: vi.fn(),
    status: vi.fn(),
    notice: vi.fn(),
  } satisfies WizardUI
}

const overridePrompts = (ui: ReturnType<typeof fakeUI>) =>
  ui.select.mock.calls.filter(([message]) => message.startsWith("Hub uses a generated hostname"))

describe("askPublicShare", () => {
  it("keeps sharing off on a first install without asking", async () => {
    const ui = fakeUI({ selects: ["on"] })

    await expect(askPublicShare(ui, undefined, { firstInstall: true, hubHost: customHost })).resolves.toEqual({ reader: "off" })
    expect(ui.select).not.toHaveBeenCalled()
    expect(ui.text).not.toHaveBeenCalled()
  })

  it("turns sharing on for a Hub on a custom domain without offering the shared-site override", async () => {
    const ui = fakeUI({ selects: ["on"], texts: ["share.example.net"] })

    await expect(askPublicShare(ui, undefined, { hubHost: customHost })).resolves.toEqual({
      reader: "on",
      hostname: "share.example.net",
    })
    expect(overridePrompts(ui)).toEqual([])
  })

  it("keeps sharing off for a Hub on its generated hostname unless the operator selects the override", async () => {
    const ui = fakeUI({ selects: ["on"] })

    await expect(askPublicShare(ui, undefined, { hubHost: generatedHost })).resolves.toEqual({ reader: "off" })
    expect(ui.notice).toHaveBeenCalledWith("warning", expect.stringMatching(/non-production/))
    expect(overridePrompts(ui)).toHaveLength(1)
  })

  it("records the non-production override when the operator accepts it for a generated Hub", async () => {
    const ui = fakeUI({ selects: ["on", "accept"] })

    await expect(askPublicShare(ui, undefined, { hubHost: generatedHost })).resolves.toEqual({
      reader: "on",
      allowSharedSite: true,
    })
  })

  it("offers the saved choice first so an unchanged re-run keeps it", async () => {
    const saved: PublicShareChoice = { reader: "on", hostname: "share.example.net", allowSharedSite: true }
    const ui = fakeUI({})

    await expect(askPublicShare(ui, saved, { hubHost: generatedHost })).resolves.toEqual(saved)
  })

  it("asks again for a hostname under azurecontainerapps.io", async () => {
    const ui = fakeUI({ selects: ["on"], texts: ["share.eastus2.azurecontainerapps.io", "share.example.net"] })

    await expect(askPublicShare(ui, undefined, { hubHost: customHost })).resolves.toEqual({
      reader: "on",
      hostname: "share.example.net",
    })
    expect(ui.notice).toHaveBeenCalledWith("error", expect.any(String))
  })

  it("removes the reader without asking for a hostname or the override", async () => {
    const ui = fakeUI({ selects: ["removed"] })
    const saved: PublicShareChoice = { reader: "on", hostname: "share.example.net", allowSharedSite: true }

    await expect(askPublicShare(ui, saved, { hubHost: generatedHost })).resolves.toEqual({ reader: "removed" })
    expect(ui.text).not.toHaveBeenCalled()
    expect(overridePrompts(ui)).toEqual([])
  })
})
