import { installBridge as installPreviewBridge } from ".."
import { installCanvasRouteBridge } from "../install-canvas-route-bridge"

const installed = Symbol.for("replica.canvas.bridge.v1")
const bridgeWindow = window as Window & { [installed]?: boolean | (() => void) }

export function installBridge(origin: string) {
  installPreviewBridge(origin)
  const releasePreview = bridgeWindow[installed]
  if (typeof releasePreview !== "function") throw new Error("The canvas bridge did not install.")
  const releaseRoute = installCanvasRouteBridge(origin)
  bridgeWindow[installed] = () => {
    releaseRoute()
    releasePreview()
  }
}
