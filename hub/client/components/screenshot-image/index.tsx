import type { ComponentProps } from "react"

import { useScreenshotSrc } from "@hooks/use-screenshot-src"

/** Selects a retained screenshot using Hub's resolved theme, including explicit overrides. */
export function ScreenshotImage({
  src,
  darkSrc,
  ...props
}: ComponentProps<"img"> & { alt: string; darkSrc?: string }) {
  const screenshotSrc = useScreenshotSrc(src, darkSrc)
  return <img {...props} src={screenshotSrc} />
}
