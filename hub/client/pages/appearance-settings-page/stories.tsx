import { useState } from "react"

import type { Meta, StoryObj } from "@storybook/react-vite"

import { AppearanceSettingsPage } from "."

const meta = {
  title: "Hub/Pages/Settings/Appearance",
  component: AppearanceSettingsPage,
  render: function Render(args) {
    const [colorMode, setColorMode] = useState(args.colorMode)
    return (
      <AppearanceSettingsPage
        {...args}
        colorMode={colorMode}
        onColorModeChange={(mode) => {
          setColorMode(mode)
          args.onColorModeChange(mode)
        }}
      />
    )
  },
  args: {
    colorMode: "auto",
    onColorModeChange: () => {},
    data: {
      heading: "Appearance",
      description: "Choose how Hub looks.",
      themeLabel: "Theme",
      options: [
        { value: "light", label: "Light", description: "Always use light theme" },
        { value: "dark", label: "Dark", description: "Always use dark theme" },
        {
          value: "auto",
          label: "System",
          description: "Match system theme",
        },
      ],
    },
  },
} satisfies Meta<typeof AppearanceSettingsPage>

export default meta
type Story = StoryObj<typeof meta>

export const System: Story = {}
export const Light: Story = { args: { colorMode: "light" } }
export const Dark: Story = { args: { colorMode: "dark" } }
