import { useRef, useState, useSyncExternalStore } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"

import type { ControlsPanelLayout } from "@components/prototype-controls-panel/types"
import { useHubTheme } from "@hooks/use-hub-theme"
import { browserPreviewCopy } from "@utils/prototype-canvas/browser-en"
import { copy } from "@utils/prototype-canvas/en"
import { createControls } from "@utils/prototype-controls/controls.mjs"
import type { PanelState } from "@utils/prototype-controls-connection"
import { scopeProjection } from "@utils/prototype-controls-protocol/scope-projection"

import { BrowserPrototypePreviewSurface } from "."
import "@application/prototype-canvas/styles.css"

function BrowserPreviewExample({
  addressTooLong = false,
  minimized = false,
  status = "ready",
}: {
  addressTooLong?: boolean
  minimized?: boolean
  status?: "ready" | "no-controls" | "missing-runtime"
}) {
  const { resolvedColorMode } = useHubTheme()
  const frameRef = useRef<HTMLIFrameElement>(null)
  const shellRef = useRef<HTMLElement>(null)
  const [currentStatus, setCurrentStatus] = useState(status)
  const [layout, setLayout] = useState<ControlsPanelLayout>({
    position: null,
    collapsed: minimized,
    collapsedGroups: {},
  })
  const [controller] = useState(() =>
    createControls({
      version: 1,
      scope: "signalRoom",
      controls: [
        { id: "title", label: "Headline", type: "text", default: "A room for ideas in motion." },
      ],
    }),
  )
  useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  function applyHeadline() {
    const heading = frameRef.current?.contentDocument?.querySelector("h1")
    if (heading) heading.textContent = String(controller.getSnapshot().values.title)
  }
  const panel: PanelState = {
    runtimeAvailable: currentStatus !== "missing-runtime",
    status: currentStatus,
    scopes: currentStatus === "ready" ? [scopeProjection(controller)] : [],
    loading: false,
    notice: "",
    error: currentStatus === "missing-runtime" ? copy.controlsLocalConnectionFailed : "",
    storageError: addressTooLong ? browserPreviewCopy.addressTooLong : "",
    resetting: false,
  }

  return (
    <BrowserPrototypePreviewSurface
      name="Signal room"
      source="/prototype-preview/templates/signal-room.html"
      frameKey={0}
      frameRef={frameRef}
      shellRef={shellRef}
      onFrameLoad={currentStatus === "ready" ? applyHeadline : undefined}
      appearance={resolvedColorMode}
      state={panel}
      connection={{
        command: (operation, _scope, id, value) => {
          if (operation !== "update" || id !== "title" || typeof value !== "string")
            return Promise.reject(new Error("This example only supports headline edits."))
          controller.update(id, value)
          applyHeadline()
          return Promise.resolve({ value: controller.getSnapshot().values.title })
        },
        retry: () => setCurrentStatus("ready"),
        resetAll: () => {
          controller.reset()
          applyHeadline()
          return Promise.resolve()
        },
      }}
      layout={layout}
      onLayoutChange={setLayout}
    />
  )
}

const meta = {
  title: "Prototype canvas/Browser preview",
  component: BrowserPreviewExample,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div style={{ height: "100vh" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof BrowserPreviewExample>

export default meta
type Story = StoryObj<typeof meta>

export const Expanded: Story = {}
export const Minimized: Story = { args: { minimized: true } }
export const MinimizedAddressWarning: Story = { args: { addressTooLong: true, minimized: true } }
export const NoOptions: Story = { args: { status: "no-controls" } }
export const ConnectionFailure: Story = { args: { status: "missing-runtime" } }
