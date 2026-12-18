import { useOptionalHubTheme } from "@hooks/use-optional-hub-theme"

export function useScreenshotSrc(src?: string, darkSrc?: string) {
  const theme = useOptionalHubTheme()
  return theme?.resolvedColorMode === "dark" && darkSrc ? darkSrc : src
}
