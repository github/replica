import { useDarkPrimerTheme } from "@hooks/use-dark-primer-theme"

export function useScreenshotSrc(src?: string, darkSrc?: string) {
  const dark = useDarkPrimerTheme()
  return dark && darkSrc ? darkSrc : src
}
