import { useOptionalHubTheme } from "@hooks/use-optional-hub-theme"
import { AppearanceSettingsPage } from "@pages/appearance-settings-page"

import type { WorkspaceRouteHandle } from "../workspace/types"

export const handle = {
  workspaceSection: "appearance",
  independentOfRepositoryNavigation: true,
} satisfies WorkspaceRouteHandle

export function meta() {
  return [{ title: "Appearance - Replica Hub" }]
}

export default function SettingsAppearance() {
  const theme = useOptionalHubTheme()
  return (
    <AppearanceSettingsPage
      colorMode={theme?.colorMode ?? "auto"}
      onColorModeChange={(mode) => theme?.setColorMode(mode)}
      data={{
        heading: "Appearance",
        description: "Choose how Hub looks.",
        themeLabel: "Theme",
        options: [
          {
            value: "auto",
            label: "System",
            description: "Match your device's light or dark setting.",
          },
          { value: "light", label: "Light", description: "Always use the light theme." },
          { value: "dark", label: "Dark", description: "Always use the dark theme." },
        ],
      }}
    />
  )
}
