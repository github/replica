import type { Meta, StoryObj } from "@storybook/react-vite"
import {
  hubSettingsLayoutData as data,
  hubSettingsPersonalGroup as personal,
} from "@/storybook/fixtures/hub-administration"

import { HubSettingsLayout } from "."

const meta = {
  title: "Hub/Features/Settings Layout",
  component: HubSettingsLayout,
  parameters: { layout: "fullscreen" },
  args: {
    data,
    children: <div style={{ padding: "1.5rem" }}>The selected settings page appears here.</div>,
  },
} satisfies Meta<typeof HubSettingsLayout>

export default meta
type Story = StoryObj<typeof meta>

export const Administrator: Story = {}

export const Member: Story = {
  args: { data: { ...data, groups: [personal], selectedSection: "appearance" } },
}

export const NarrowList: Story = {
  args: { data: { ...data, selectedSection: null, view: "list" } },
  globals: { viewport: { value: "phone", isRotated: false } },
  parameters: {
    viewport: {
      options: { phone: { name: "Phone", styles: { width: "390px", height: "844px" } } },
    },
  },
}

export const NarrowSection: Story = {
  globals: NarrowList.globals,
  parameters: NarrowList.parameters,
}
