import { createRef, useRef, useState, type ComponentProps } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"

import { HubConnectionDialog } from "."
import { copy } from "@utils/prototype-canvas/en"
import type { HubStatus } from "@utils/prototype-canvas/types"

function ConnectionDemo(args: ComponentProps<typeof HubConnectionDialog>) {
  const [status, setStatus] = useState(args.status)
  const [pairing, setPairing] = useState(args.pairing)
  const selectedOrigin = useRef(args.status?.hubOrigin)
  return (
    <HubConnectionDialog
      {...args}
      status={status}
      pairing={pairing}
      onSelectHub={async (origin) => {
        await args.onSelectHub(origin)
        selectedOrigin.current = origin
        const selected: HubStatus = { ...status, state: "disconnected", hubOrigin: origin }
        setStatus(selected)
        return selected
      }}
      onConnect={async (origin) => {
        await args.onConnect(origin)
        const approvalOrigin = origin ?? selectedOrigin.current
        if (approvalOrigin && !args.connecting && !args.error)
          setPairing({
            verificationUrl: new URL("/canvas/pair/ABCD1234", approvalOrigin).href,
            userCode: "ABCD1234",
          })
      }}
      onCancelPairing={
        args.onCancelPairing &&
        (async () => {
          await args.onCancelPairing?.()
          setPairing(null)
        })
      }
    />
  )
}

const meta = {
  title: "Prototype canvas/Hub connection dialog",
  component: HubConnectionDialog,
  args: {
    status: {
      state: "disconnected",
      repository: "github/prototype",
      hubOrigin: "https://hub.example.com",
    },
    connecting: false,
    error: "",
    onConnect: async () => {},
    onSelectHub: (): Promise<HubStatus | null> => Promise.resolve(null),
    onResetHub: () => Promise.resolve("https://hub.example.com"),
    onCancelPairing: async () => {},
    onClose: () => {},
    hubButtonRef: createRef<HTMLButtonElement>(),
  },
  render: (args) => <ConnectionDemo {...args} />,
} satisfies Meta<typeof HubConnectionDialog>

export default meta
type Story = StoryObj<typeof meta>

export const Connect: Story = {}
export const Editing: Story = {
  play: async ({ canvas, userEvent }) => {
    const edit = await canvas.findByRole("button", { name: "Edit Hub URL" })
    await userEvent.click(edit)
  },
}
export const ChooseHub: Story = {
  args: { status: { state: "unconfigured", repository: "github/prototype" } },
}
export const OpeningBrowser: Story = { args: { connecting: true } }
export const AwaitingApproval: Story = {
  play: async ({ canvas }) => {
    const group = await canvas.findByRole("group", { name: "Browser approval" })
    if (!group.querySelector("a") || !group.querySelector("button"))
      throw new Error("Pending approval needs joined link and copy actions.")
    if (group.querySelector("a") !== group.ownerDocument.activeElement)
      throw new Error("Pending approval must focus the approval link.")
    const url = await canvas.findByRole("textbox", { name: copy.hubUrl })
    if (!(url instanceof HTMLInputElement) || !url.readOnly)
      throw new Error("Pending approval must keep the Hub URL visible and read-only.")
    const cancel = await canvas.findByRole("button", { name: copy.cancelHubApproval })
    if (!cancel.className.includes("Button--size-medium"))
      throw new Error("Pending approval's change-Hub action must match the primary button size.")
  },
  args: {
    pairing: {
      verificationUrl: "https://hub.example.com/canvas/pair/ABCD1234",
      userCode: "ABCD1234",
    },
  },
}
export const BrowserUnavailable: Story = {
  args: {
    ...AwaitingApproval.args,
    error: "Could not open your browser. Open or copy the approval link below.",
  },
}
export const ChangeHubDuringApproval: Story = {
  args: AwaitingApproval.args,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: copy.cancelHubApproval }))
    await canvas.findByLabelText(copy.hubUrl, { selector: "input:not([readonly])" })
  },
}
export const ConnectionFailed: Story = {
  args: { error: "Hub could not verify repository access. Retry the connection." },
}
export const RepositoryUnavailable: Story = {
  args: { status: { state: "disconnected", hubOrigin: "https://hub.example.com" } },
}
export const ConnectingEditedUrl: Story = {
  args: {
    onResetHub: () => Promise.resolve("https://new-hub.example.com"),
    onSelectHub: () => new Promise(() => {}),
  },
  play: async (context) => {
    await Editing.play?.(context)
    await context.userEvent.click(
      context.canvas.getByRole("button", { name: copy.useRepositoryHub }),
    )
    await context.canvas.findByDisplayValue("https://new-hub.example.com")
    await context.userEvent.click(context.canvas.getByRole("button", { name: copy.connectToHub }))
  },
}
export const SelectionFailed: Story = {
  args: {
    ...ConnectingEditedUrl.args,
    onSelectHub: () => Promise.reject(new Error("Could not change the Hub URL. Try again.")),
  },
  play: async (context) => {
    await ConnectingEditedUrl.play?.(context)
    await context.canvas.findByRole("alert")
  },
}
export const ResettingUrl: Story = {
  args: { onResetHub: () => new Promise(() => {}) },
  play: async (context) => {
    await Editing.play?.(context)
    await context.userEvent.click(
      context.canvas.getByRole("button", { name: copy.useRepositoryHub }),
    )
  },
}
export const ResetFailed: Story = {
  args: {
    onResetHub: () => Promise.reject(new Error("Could not read the repository's Hub URL.")),
  },
  play: async (context) => {
    await ResettingUrl.play?.(context)
    await context.canvas.findByRole("alert")
  },
}
