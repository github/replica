import { useState } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"

import {
  authenticatedHubWorkspaceData,
  hubAdministrationData,
} from "@/storybook/fixtures/hub-administration"

import { PrototypePublishingPage } from "."
import type { PrototypePublishingPageData } from "./types"

const common = {
  ...hubAdministrationData,
  administrationWorkspace: {
    ...hubAdministrationData.administrationWorkspace,
    selectedSection: "publishing" as const,
  },
  heading: "Prototype publishing",
  description:
    "Choose which repositories publish new prototype Builds to the private prototype service. Builds that are already published stay available.",
}

const data: PrototypePublishingPageData = {
  ...common,
  state: "ready",
  emptyHeading: "No connected repositories",
  emptyLabel:
    "Repositories appear here after the Hub's GitHub App is installed on them. New repositories start with publishing off.",
  listLabel: "Repositories",
  repositories: [
    {
      id: "00000000-0000-4000-8000-000000000101",
      nameWithOwner: "github/empty",
      enabled: false,
      switchLabel: "Publish Builds from github/empty",
      statusLabel: "No published Builds yet",
    },
    {
      id: "00000000-0000-4000-8000-000000000102",
      nameWithOwner: "github/prototype",
      enabled: true,
      switchLabel: "Publish Builds from github/prototype",
      statusLabel: "Last published Build created December 3, 2026",
    },
    {
      id: "00000000-0000-4000-8000-000000000103",
      nameWithOwner: "octocat/hello-world",
      enabled: false,
      switchLabel: "Publish Builds from octocat/hello-world",
      statusLabel: "Last published Build created November 18, 2026",
    },
  ],
}

/** Keeps each switch's position in story state, like a saved change. */
function InteractivePage({ data: initial }: { data: PrototypePublishingPageData }) {
  const [current, setCurrent] = useState(initial)
  return (
    <PrototypePublishingPage
      data={current}
      onToggle={(repositoryId, enabled) => {
        if (current.state !== "ready") return
        setCurrent({
          ...current,
          repositories: current.repositories.map((repository) =>
            repository.id === repositoryId ? { ...repository, enabled } : repository,
          ),
        })
      }}
    />
  )
}

const meta = {
  title: "Hub/Pages/Security/Prototype publishing",
  component: PrototypePublishingPage,
  parameters: { layout: "fullscreen" },
  args: { data, onToggle: () => {} },
  render: (args) => <InteractivePage data={args.data} />,
} satisfies Meta<typeof PrototypePublishingPage>

export default meta
type Story = StoryObj<typeof meta>

export const Multiple: Story = {}

export const Single: Story = {
  args: { data: { ...data, repositories: data.repositories.slice(1, 2) } },
}

export const Saving: Story = {
  render: (args) => <PrototypePublishingPage {...args} busy />,
}

export const Empty: Story = {
  args: { data: { ...data, repositories: [] } },
}

export const ServiceNotSetUp: Story = {
  args: {
    data: {
      ...common,
      state: "unavailable",
      emptyHeading: "The private prototype service is not set up",
      emptyLabel:
        "This Hub does not publish Builds to the private prototype service. Turn on publishing when you install or update Hub, then choose repositories here.",
    },
  },
}

export const AccessRemoved: Story = {
  args: {
    data: {
      ...hubAdministrationData,
      heading: common.heading,
      description: common.description,
      state: "access-denied",
      administrationWorkspace: null,
      authenticatedWorkspace: { ...authenticatedHubWorkspaceData, selectedSection: "publishing" },
      auditPath: null,
      hubAdminsPath: null,
      sharingSettingsPath: null,
      githubAppPath: null,
      sessionRevocationPath: null,
      emptyLabel: "Only Hub administrators can view or change prototype publishing.",
    },
  },
}
