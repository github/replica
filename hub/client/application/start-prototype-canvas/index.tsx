import { createRoot } from "react-dom/client"

import { BrowserPrototypePreview } from "../browser-prototype-preview"
import type { BrowserPreviewConfig } from "../browser-prototype-preview/types"
import { App } from "../prototype-canvas"
import type { CanvasBootstrap } from "@utils/prototype-canvas/types"

declare global {
  interface Window {
    __REPLICA_CANVAS__: CanvasBootstrap | BrowserPreviewConfig
  }
}

const root = document.querySelector("#root")
if (!root) throw new Error("Replica prototype renderer root is missing.")

const config = window.__REPLICA_CANVAS__
createRoot(root).render(
  "surface" in config ? <BrowserPrototypePreview config={config} /> : <App config={config} />,
)
