export const buildScreenshotSizes = ["desktop", "narrow", "desktop-dark", "narrow-dark"] as const

export type BuildScreenshotSize = (typeof buildScreenshotSizes)[number]

export type BuildArtifactUrl = (
  buildId: string,
  repositoryId: string,
  prototypeId: string,
  buildNumber: number,
  target: "preview" | BuildScreenshotSize,
) => string | null
