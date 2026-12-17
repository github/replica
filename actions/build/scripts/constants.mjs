import viewports from "../../../hub/client/utils/screenshot-viewports/viewports.json" with { type: "json" }

export const ARTIFACT_NAME = "replica-build-v1"
export const SCREENSHOTS_ARTIFACT_NAME = "replica-screenshots-v1"
export const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
}
export const MAX_ENTRIES = 2_000
export const MAX_FILE_BYTES = 100 * 1024 * 1024
export const MAX_PATH_DEPTH = 20
// Hub limits package entry names, including the `dist/` prefix, to 2,048 bytes.
export const MAX_PATH_BYTES = 2_043
export const MAX_SCREENSHOT_BYTES = 25 * 1024 * 1024
export const MAX_SCREENSHOT_HEIGHT = 16_384
// Hub stores at most this much dist output per Build.
export const MAX_TOTAL_BYTES = 200 * 1024 * 1024
// Leaves room for templates.json and inline screenshots alongside dist.
export const MAX_DIST_PACKAGE_BYTES = 250 * 1024 * 1024
export const MAX_SCREENSHOT_PACKAGE_BYTES = 150 * 1024 * 1024
export const MAX_TEMPLATES = 12
export const MAX_TEMPLATE_MANIFEST_BYTES = 16 * 1024
export const START_ROUTE = "/"
export const VIEWPORTS = Object.entries(viewports).map(([name, dimensions]) => ({
  name,
  ...dimensions,
}))
