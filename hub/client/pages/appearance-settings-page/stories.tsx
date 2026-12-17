import type { Meta, StoryObj } from "@storybook/react-vite"

import { AppearanceSettingsPage } from "."

const meta = {
  title: "Hub/Pages/Settings/Appearance",
  component: AppearanceSettingsPage,
  args: {
    colorMode: "auto",
    onColorModeChange: () => {},
    data: {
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
    },
  },
} satisfies Meta<typeof AppearanceSettingsPage>

export default meta
type Story = StoryObj<typeof meta>

export const System: Story = {}
export const Dark: Story = { args: { colorMode: "dark" } }
