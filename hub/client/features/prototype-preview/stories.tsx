import { createRef } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"

import { replicaBrowseData } from "@/storybook/fixtures/replica-browse"

import { PrototypePreview } from "."

const previewUrl = new URL("prototype-preview/index.html", window.location.href).toString()
const controlsPreviewUrl = new URL(
  "/prototype-preview/build-controls/index.html",
  window.location.href,
)
const meta = {
  title: "Hub/Features/Prototype Preview",
  component: PrototypePreview,
  args: {
    address: previewUrl,
    copy: { ...replicaBrowseData, openInNewTabLabel: "Open in new tab" },
    iframeRef: createRef<HTMLIFrameElement>(),
    previewUrl,
    frameTitle: "Replica preview",
    previewTheme: "light",
  },
  decorators: [
    (Story) => (
      <div style={{ display: "flex", height: "36rem" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PrototypePreview>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = {}

export const WithControls: Story = {
  args: {
    controlsIdentity: "storybook-preview-controls",
    address: controlsPreviewUrl.href,
    previewUrl: controlsPreviewUrl.href,
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Options" }))
    await canvas.findByRole("textbox", { name: "Title" })
  },
}

export const MinimizedControls: Story = {
  ...WithControls,
  args: { ...WithControls.args, minimized: true },
}

const appOwnedPreviewUrl = new URL(controlsPreviewUrl)
appOwnedPreviewUrl.searchParams.set("example", "app-owned")
appOwnedPreviewUrl.searchParams.set("rc", "1")
appOwnedPreviewUrl.searchParams.set("rc.storyPage.title", JSON.stringify("Legacy title"))

export const AppOwnedOptions: Story = {
  args: {
    ...WithControls.args,
    controlsIdentity: "storybook-preview-app-owned-options",
    previewUrl: appOwnedPreviewUrl.href,
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Options" }))
    const frame = canvas.getByTitle("Replica preview")
    if (!(frame instanceof HTMLIFrameElement)) throw new Error("The preview fixture did not load.")
    await waitFor(
      async () => {
        await expect(canvas.getByRole("textbox", { name: "Title" })).toHaveValue(
          "Title from the app",
        )
        await expect(frame.contentDocument?.querySelector("h1")).toHaveTextContent(
          "Title from the app",
        )
        await expect(frame.contentWindow?.location.search).not.toContain("rc.storyPage.title")
        await expect(canvas.getByRole("button", { name: "Reset all options" })).toBeEnabled()
      },
      { timeout: 10_000 },
    )
  },
}

export const MissingControlsRuntime: Story = {
  args: { controlsIdentity: "storybook-preview-missing-controls-runtime" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Options" }))
    await waitFor(
      () =>
        expect(
          canvas.getByText(
            "Build Options did not connect. Reload the preview or check its definitions.",
          ),
        ).toBeVisible(),
      { timeout: 10_000 },
    )
    await expect(
      canvas.queryByRole("button", { name: "Diagnose with Copilot" }),
    ).not.toBeInTheDocument()
  },
}
