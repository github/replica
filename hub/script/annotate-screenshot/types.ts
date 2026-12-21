export type ScreenshotPoint = { x: number; y: number }
export type ScreenshotBounds = { x: number; y: number; width: number; height: number }

export type ScreenshotAnnotation = {
  sourcePath: string
  outputPath: string
  label: string
  labelPosition: ScreenshotPoint
  target: ScreenshotBounds
}
