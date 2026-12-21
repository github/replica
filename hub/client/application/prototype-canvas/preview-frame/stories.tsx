import { ThemeProvider } from "@primer/react/next"
import { useRef, useState } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"

import { BrowserBar } from "@components/prototype-browser-bar"
import { Toolbar } from "@components/prototype-canvas-toolbar"
import { useHubTheme } from "@hooks/use-hub-theme"
import { copy } from "@utils/prototype-canvas/en"
import { publicationExamples } from "@utils/resolve-prototype-publication/fixtures"

import { CanvasPreviewFrame } from "."
import "../styles.css"

function ConnectedPreview({
  healthError,
  startPageError,
}: {
  healthError: string
  startPageError?: string
}) {
  const { resolvedColorMode } = useHubTheme()
  const [selectedAppearance, setAppearance] = useState<"light" | "dark">()
  const appearance = selectedAppearance ?? resolvedColorMode
  const [prototypeUrl, setPrototypeUrl] = useState(
    () => new URL("/prototype-preview/index.html", window.location.href).href,
  )
  const [frameKey, setFrameKey] = useState(0)
  const publishButtonRef = useRef<HTMLButtonElement>(null)
  const titleButtonRef = useRef<HTMLButtonElement>(null)
  const config = { prototypeUrl, name: "Welcome prototype", token: "fixture-only" }
  const fixture = publicationExamples["Unpublished branch"]
  if (!fixture) throw new Error("The unpublished branch fixture is missing.")

  return (
    <div style={{ height: "100vh" }}>
      <ThemeProvider colorMode={appearance}>
        <div className="canvas-base">
          <main className="canvas-shell">
            <BrowserBar
              address={prototypeUrl}
              appearance={appearance}
              onAppearanceChange={setAppearance}
              onNavigate={setPrototypeUrl}
              onOpenTab={async () => {}}
              onReload={() => setFrameKey((current) => current + 1)}
            />
            <Toolbar
              config={config}
              state={fixture.state}
              publishing={false}
              publishButtonRef={publishButtonRef}
              titleButtonRef={titleButtonRef}
              onBuildDetails={() => {}}
              onPublish={() => {}}
            />
            <CanvasPreviewFrame
              frameKey={frameKey}
              title={copy.prototypeFrameTitle(config.name)}
              source={prototypeUrl}
              appearance={appearance}
              healthError={healthError}
              startPageError={startPageError}
            />
          </main>
        </div>
      </ThemeProvider>
    </div>
  )
}

const meta = {
  title: "Prototype canvas/Preview frame",
  component: ConnectedPreview,
  parameters: { layout: "fullscreen" },
  args: { healthError: "Could not check prototype status." },
} satisfies Meta<typeof ConnectedPreview>

export default meta
type Story = StoryObj<typeof meta>

export const HealthCheckFailed: Story = {}

export const StartPageImportFailed: Story = {
  args: {
    healthError: "",
    startPageError:
      'Could not import .prototype: use a JSON object with a local startPage route, such as {"startPage": "/settings"}. Fix the file and push a new commit, or set the start page here.',
  },
}
