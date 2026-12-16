import type { Meta, StoryObj } from "@storybook/react-vite"
import {
  CopilotIcon,
  LinkIcon,
  MarkGithubIcon,
  PaintbrushIcon,
  PeopleIcon,
  ShieldCheckIcon,
  SignOutIcon,
  UploadIcon,
} from "@primer/octicons-react"

import { HubSettingsLayout } from "."
import type { HubSettingsLayoutData } from "./types"

const personal = {
  label: "Personal",
  items: [
    {
      section: "appearance",
      label: "Appearance",
      path: "/settings/appearance",
      icon: PaintbrushIcon,
    },
    { section: "canvas", label: "Canvas connections", path: "/canvas/connections", icon: LinkIcon },
  ],
}

const administration = {
  label: "Administration",
  items: [
    {
      section: "admins",
      label: "Hub administrators",
      path: "/settings/administrators",
      icon: PeopleIcon,
    },
    { section: "sharing", label: "Public sharing", path: "/settings/sharing", icon: LinkIcon },
    {
      section: "publishing",
      label: "Prototype publishing",
      path: "/settings/publishing",
      icon: UploadIcon,
    },
    {
      section: "sessions",
      label: "End all Hub sessions",
      path: "/settings/sessions",
      icon: SignOutIcon,
    },
    {
      section: "copilot",
      label: "Copilot connection",
      path: "/settings/copilot",
      icon: CopilotIcon,
    },
    {
      section: "github",
      label: "GitHub App",
      path: "/settings/github/setup",
      icon: MarkGithubIcon,
      opensPage: true,
    },
    {
      section: "audit",
      label: "Security audit",
      path: "/settings/audit?scope=hub",
      icon: ShieldCheckIcon,
      opensPage: true,
    },
  ],
}

const data: HubSettingsLayoutData = {
  title: "Settings",
  backLabel: "All settings",
  backPath: "/settings",
  navigationLabel: "Settings sections",
  opensPageLabel: "opens a full page",
  groups: [personal, administration],
  selectedSection: "admins",
  view: "section",
}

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
