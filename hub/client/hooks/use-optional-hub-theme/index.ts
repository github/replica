import { useContext } from "react"

import { HubThemeContext } from "@hooks/use-hub-theme/context"

export function useOptionalHubTheme() {
  return useContext(HubThemeContext)
}
