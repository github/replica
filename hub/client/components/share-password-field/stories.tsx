import type { Meta, StoryObj } from "@storybook/react-vite"

import { SharePasswordField } from "."

const meta = {
  title: "Components/Share Password Field",
  component: SharePasswordField,
  args: {
    labels: {
      label: "Password",
      hint: "Generated for you. Copy it now; Hub can't show it again after you save it.",
      copy: "Copy password",
      copied: "Password copied",
      copyError: "Copy failed",
      regenerate: "Generate a new password",
      show: "Show password",
      hide: "Hide password",
    },
    name: "share_link[password]",
    required: true,
    minLength: 16,
    generate: () => "Kp7mQx3vTz9RfW2hNc8d",
  },
  decorators: [
    (Story) => (
      <form style={{ maxWidth: "28rem" }} onSubmit={(event) => event.preventDefault()}>
        <Story />
      </form>
    ),
  ],
} satisfies Meta<typeof SharePasswordField>

export default meta
type Story = StoryObj<typeof meta>

export const Required: Story = {}
export const Optional: Story = { args: { required: false } }
export const Disabled: Story = { args: { disabled: true } }
