import type { Meta, StoryObj } from "@storybook/react-vite"
import { fn } from "storybook/test"

import { HubConfirmDialog } from "."

const meta = {
  title: "Components/Confirm Dialog",
  component: HubConfirmDialog,
  args: {
    title: "Delete “Usability review”?",
    confirmLabel: "Delete link",
    cancelLabel: "Cancel",
    onConfirm: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof HubConfirmDialog>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Dark: Story = { globals: { colorMode: "night" } }
