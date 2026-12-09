import { describe, expect, it, vi } from "vitest"

import type { PublicShareChoice, WizardUI } from "../types.ts"
import { askPublicShare } from "./index.ts"

const generatedHost = "sample-hub.example.eastus2.azurecontainerapps.io"
const customHost = "replica.coreai.design"

// Answers each select with the given value, or the first (default) option, and each text in order.
function fakeUI({
  selects = [],
  texts = [],
  confirm = true,
}: {
  selects?: string[]
  texts?: string[]
  confirm?: boolean
}) {
  return {
    cloud: vi.fn(async () => "azure" as const),
    select: vi.fn(
      async (_: string, options: { value: string }[]) => selects.shift() ?? options[0]!.value,
    ),
    text: vi.fn(async (_message: string, initial?: string) => texts.shift() ?? initial ?? ""),
    confirm: vi.fn(async () => confirm),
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

    await expect(
      askPublicShare(ui, undefined, { firstInstall: true, hubHost: customHost }),
    ).resolves.toEqual({ reader: "off" })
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

    await expect(askPublicShare(ui, undefined, { hubHost: generatedHost })).resolves.toEqual({
      reader: "off",
    })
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
    const saved: PublicShareChoice = {
      reader: "on",
      hostname: "share.example.net",
      allowSharedSite: true,
    }
    const ui = fakeUI({})

    await expect(askPublicShare(ui, saved, { hubHost: generatedHost })).resolves.toEqual(saved)
  })

  it("asks again for a hostname under azurecontainerapps.io", async () => {
    const ui = fakeUI({
      selects: ["on"],
      texts: ["share.eastus2.azurecontainerapps.io", "share.example.net"],
    })

    await expect(askPublicShare(ui, undefined, { hubHost: customHost })).resolves.toEqual({
      reader: "on",
      hostname: "share.example.net",
    })
    expect(ui.notice).toHaveBeenCalledWith("error", expect.any(String))
  })

  it("removes the reader without asking for a hostname or the override", async () => {
    const ui = fakeUI({ selects: ["removed"] })
    const saved: PublicShareChoice = {
      reader: "on",
      hostname: "share.example.net",
      allowSharedSite: true,
    }

    await expect(askPublicShare(ui, saved, { hubHost: generatedHost })).resolves.toEqual({
      reader: "removed",
    })
    expect(ui.text).not.toHaveBeenCalled()
    expect(overridePrompts(ui)).toEqual([])
  })

  it.each(["off", "removed"])(
    "warns that %s revokes every existing link and turns sharing off only after confirmation",
    async (reader) => {
      const ui = fakeUI({ selects: [reader] })
      const saved: PublicShareChoice = { reader: "on" }

      await expect(
        askPublicShare(ui, saved, { hubHost: customHost, persisted: saved }),
      ).resolves.toEqual({ reader })
      expect(ui.notice).toHaveBeenCalledWith(
        "warning",
        expect.stringMatching(/revokes every existing public link permanently/),
      )
      expect(ui.confirm).toHaveBeenCalledOnce()
    },
  )

  it("keeps sharing on with the saved choice when the operator declines to revoke existing links", async () => {
    const ui = fakeUI({ selects: ["off"], confirm: false })
    const saved: PublicShareChoice = { reader: "on", hostname: "share.example.net" }

    await expect(
      askPublicShare(ui, saved, { hubHost: customHost, persisted: saved }),
    ).resolves.toBe(saved)
  })

  it("does not ask to revoke links after a refused On when the installation never shared", async () => {
    const ui = fakeUI({ selects: ["off"] })

    await expect(askPublicShare(ui, { reader: "on" }, { hubHost: customHost })).resolves.toEqual({
      reader: "off",
    })
    expect(ui.confirm).not.toHaveBeenCalled()
  })

  it("keeps the installation's saved choice, not a refused answer, when revoking is declined", async () => {
    const ui = fakeUI({ selects: ["off"], confirm: false })
    const persisted: PublicShareChoice = { reader: "on", hostname: "share.example.net" }

    await expect(
      askPublicShare(
        ui,
        { reader: "on", hostname: "other.example.org" },
        { hubHost: customHost, persisted },
      ),
    ).resolves.toBe(persisted)
  })

  it("does not ask to revoke links when sharing was not on", async () => {
    const ui = fakeUI({ selects: ["removed"] })

    await expect(askPublicShare(ui, { reader: "off" }, { hubHost: customHost })).resolves.toEqual({
      reader: "removed",
    })
    expect(ui.confirm).not.toHaveBeenCalled()
  })
})
