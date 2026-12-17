import { useTheme } from "@primer/react/next"
import type { ComponentProps } from "react"

/** Selects a retained screenshot using the nearest Primer theme, including explicit overrides. */
export function ScreenshotImage({
  src,
  darkSrc,
  ...props
}: ComponentProps<"img"> & { alt: string; darkSrc?: string }) {
  const { resolvedColorMode } = useTheme()
  return <img {...props} src={resolvedColorMode === "dark" && darkSrc ? darkSrc : src} />
}
