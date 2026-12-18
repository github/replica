import type { ComponentProps } from "react"

import { useDarkPrimerTheme } from "@hooks/use-dark-primer-theme"

/** Selects a retained screenshot using the nearest Primer theme, including explicit overrides. */
export function ScreenshotImage({
  src,
  darkSrc,
  ...props
}: ComponentProps<"img"> & { alt: string; darkSrc?: string }) {
  const dark = useDarkPrimerTheme()
  return <img {...props} src={dark && darkSrc ? darkSrc : src} />
}
