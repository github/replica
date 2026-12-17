export type AppearanceColorMode = "auto" | "light" | "dark"

export interface AppearanceSettingsPageData {
  heading: string
  description: string
  themeLabel: string
  options: Array<{ value: AppearanceColorMode; label: string; description: string }>
}
