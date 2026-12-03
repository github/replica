import { createRoot } from "react-dom/client"

import { App } from "../prototype-canvas"
import type { CanvasBootstrap } from "@utils/prototype-canvas/types"

declare global {
  interface Window {
    __REPLICA_CANVAS__: CanvasBootstrap
  }
}

const root = document.querySelector("#root")
if (!root) throw new Error("Replica prototype renderer root is missing.")

createRoot(root).render(<App config={window.__REPLICA_CANVAS__} />)
