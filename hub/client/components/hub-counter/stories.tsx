import type { Meta, StoryObj } from "@storybook/react-vite"
import { Button } from "@primer/react"

import styles from "./stories.module.css"

import { HubCounter } from "."

const meta = {
  title: "Components/Counter",
  component: HubCounter,
  args: { children: 12 },
} satisfies Meta<typeof HubCounter>

export default meta
type Story = StoryObj<typeof meta>

export const Comments: Story = {
  decorators: [
    (Story) => (
      <h2 style={{ fontSize: "1rem" }}>
        Comments <Story />
      </h2>
    ),
  ],
}

export const CanvasCounters: Story = {
  render: () => {
    return (
      <div className={styles.counters}>
        <HubCounter>0</HubCounter>
        <Button trailingVisual={<HubCounter>12</HubCounter>}>Comments</Button>
        <Button variant="primary" trailingVisual={<HubCounter>3</HubCounter>}>
          Fix all
        </Button>
        <Button variant="primary" disabled trailingVisual={<HubCounter>0</HubCounter>}>
          Fix all
        </Button>
      </div>
    )
  },
}
