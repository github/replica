import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { within } from "storybook/test"

import { authenticatedHeaderData } from "@/storybook/fixtures/authenticated-header"
import { githubEmpty, githubPrototype } from "@/storybook/fixtures/repositories"
import { keepFormsLocal } from "@/storybook/keep-forms-local"

import { PrototypeManagementPage } from "."
import type { PrototypeManagementPageData } from "./types"

const data: PrototypeManagementPageData = {
  ...authenticatedHeaderData,
  alert: null,
  backLabel: "Back to prototypes",
  collapseNavigationLabel: "Collapse sidebar",
  expandNavigationLabel: "Expand sidebar",
  navigationLabel: "Repository navigation",
  newPrototypeLabel: "Create",
  newPrototypePath: "/repositories/2001/new",
  pageTitle: "Prototypes",
  prototypesLabel: "Prototypes",
  prototypesPath: "/repositories/2001",
  repositories: [githubPrototype, githubEmpty],
  repositoryMenuLabel: "Repositories",
  repositorySelectorLabel: "Choose repository. github/prototype selected",
  selectedRepositoryId: "2001",
  sectionLoadId: "management-story",
  repositoryChoices: {
    repositories: [githubPrototype, githubEmpty],
    path: "/repositories/2001/prototypes/manage?props_at=data.repositoryChoices",
    loadingLabel: "Loading repositories…",
    errorLabel: "Hub could not load all repository choices.",
    retryLabel: "Retry repository choices",
    failed: false,
  },
  management: {
    heading: "Edit prototype listings",
    unlistedHeading: "Available branches",
    unlistedDescription:
      "Add a branch to Hub to make your prototype available for others to explore.",
    registeredHeading: "Prototypes in Hub",
    registeredEmptyLabel:
      "No prototypes in Hub yet. Once you add a branch, it will appear here so you can manage its details.",
    emptyLabel:
      "No branches available to add. When you create a new branch, it will appear here so you can add it to Hub.",
    candidateCheckFailed: false,
    candidateCheckFailedLabel: "Hub could not check which branches you can add.",
    candidateLoadingLabel: "Checking branches you can add…",
    candidateRetryLabel: "Retry branch check",
    candidateDataPath: "/repositories/2001/prototypes/manage?props_at=data.management",
    candidatePage: 1,
    candidatePageCount: 1,
    candidatePagePath: "/repositories/2001/prototypes/manage",
    paginationLabel: "Available branches pages",
    previousPageLabel: "Previous",
    previousPageAriaLabel: "Previous page",
    nextPageLabel: "Next",
    nextPageAriaLabel: "Next page",
    nameLabel: "Name",
    descriptionLabel: "Description (optional)",
    startPageLabel: "Start page (optional)",
    startPageHint: "Paste a preview URL or route, including any query or fragment.",
    startPageImportedHint: "From .prototype; editing here overrides it.",
    addLabel: "Add to Hub",
    editLabel: "Edit details",
    deleteLabel: "Delete prototype",
    deleteConfirmLabel: "Delete prototype and branch",
    deletePendingLabel: "Deleting…",
    deleteDialogHeading: "Delete",
    deleteConsequences: [
      "The prototype leaves the gallery and its share links stop working. Exported share links may keep working briefly while Hub revokes them.",
      "Its Builds and reviews stay in Hub. Prototypes branched from it are not affected.",
    ],
    saveLabel: "Save details",
    cancelLabel: "Cancel",
    addDialogHeading: "Add branch to Hub",
    editDialogHeading: "Edit prototype details",
    closeDialogLabel: "Close dialog",
    nameMaximumLength: 255,
    descriptionMaximumLength: 500,
    unlisted: [
      {
        id: "2",
        branchName: "prototype/new",
        name: "prototype/new",
        description: null,
        startPage: null,
        path: "/repositories/2001/prototypes/2/registration",
      },
      {
        id: "3",
        branchName: "prototype/navigation",
        name: "prototype/navigation",
        description: null,
        startPage: null,
        path: "/repositories/2001/prototypes/3/registration",
      },
    ],
    registered: [
      {
        id: "1",
        branchName: "prototype/welcome",
        name: "Welcome",
        description: "Explore the new welcome flow.",
        startPage: "/welcome?step=1#intro",
        path: "/repositories/2001/prototypes/1/registration",
      },
      {
        id: "4",
        branchName: "prototype/settings",
        name: "Settings",
        description: null,
        startPage: null,
        path: "/repositories/2001/prototypes/4/registration",
      },
    ],
  },
}

const meta = {
  title: "Hub/Pages/Prototypes/Manage",
  component: PrototypeManagementPage,
  decorators: [keepFormsLocal],
  args: { data },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof PrototypeManagementPage>

export default meta
type Story = StoryObj<typeof meta>

export const Multiple: Story = {
  args: {
    data: {
      ...data,
      management: {
        ...data.management,
        registered: [
          ...data.management.registered,
          ...Array.from({ length: 20 }, (_, index) => ({
            id: String(index + 5),
            branchName: `prototype/listing-example-${index + 1}`,
            name: `Listing example ${index + 1}`,
            description: null,
            startPage: null,
            path: `/repositories/2001/prototypes/${index + 5}/registration`,
          })),
        ],
      },
    },
  },
}

export const Loading: Story = {
  args: {
    candidates: { loading: true, failed: false, retry: () => {} },
    repositoryChoices: { loading: true, failed: false, retry: () => {} },
    data: {
      ...data,
      repositoryChoices: { ...data.repositoryChoices, repositories: [githubPrototype] },
      management: { ...data.management, unlisted: [], candidatePageCount: 0 },
    },
  },
}

export const Retry: Story = {
  args: {
    candidates: { loading: false, failed: true, retry: () => {} },
    repositoryChoices: { loading: false, failed: true, retry: () => {} },
  },
}

export const AddPrototype: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Add to Hub: prototype/new" }))
  },
}

export const EditStartPage: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit details: prototype/welcome" }))
  },
}

export const DeleteConfirmation: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete prototype: prototype/welcome" }),
    )
  },
}

export const RevocationPending: Story = {
  args: {
    data: {
      ...data,
      management: {
        ...data.management,
        registered: data.management.registered.filter(
          ({ branchName }) => branchName !== "prototype/welcome",
        ),
      },
    },
    warning: {
      title: "Prototype deleted. Share link revocation is pending.",
      description: "Exported share links may still work while Hub retries. No action is needed.",
    },
  },
}

export const DeleteInProgress: Story = {
  render: function PendingDeletion(args) {
    const [saving, setSaving] = useState(false)
    return (
      <div
        onSubmit={(event) => {
          // The first submit comes from the row button; confirmation submits the form directly.
          if (event.nativeEvent.submitter === null) setSaving(true)
          event.preventDefault()
        }}
      >
        <PrototypeManagementPage {...args} saving={saving} />
      </div>
    )
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete prototype: prototype/welcome" }),
    )
    const dialog = within(canvas.getByRole("alertdialog", { name: "Delete Welcome?" }))
    await userEvent.click(dialog.getByRole("button", { name: "Delete prototype and branch" }))
  },
}

export const StartPageImportFailed: Story = {
  args: {
    data: {
      ...data,
      management: {
        ...data.management,
        registered: data.management.registered.map((entry) =>
          entry.id === "4"
            ? {
                ...entry,
                startPage: "/settings",
                startPageImported: true,
                startPageImportError:
                  'Could not import .prototype: use a JSON object with a local startPage route, such as {"startPage": "/settings"}. Fix the file and push a new commit, or set the start page here.',
              }
            : entry,
        ),
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit details: prototype/settings" }))
  },
}

export const Empty: Story = {
  args: {
    data: {
      ...data,
      management: { ...data.management, candidatePageCount: 0, unlisted: [], registered: [] },
    },
  },
}

export const Single: Story = {
  args: {
    data: {
      ...data,
      management: {
        ...data.management,
        unlisted: data.management.unlisted.slice(0, 1),
        registered: [],
      },
    },
  },
}

export const BranchCheckUnavailable: Story = {
  args: {
    data: {
      ...data,
      management: {
        ...data.management,
        candidateCheckFailed: true,
        candidatePageCount: 0,
        unlisted: [],
      },
    },
  },
}

export const FirstPage: Story = {
  args: {
    data: {
      ...data,
      management: {
        ...data.management,
        candidatePageCount: 2,
        unlisted: Array.from({ length: 10 }, (_, index) => ({
          id: String(index + 5),
          branchName: `prototype/branch-${String(index + 1).padStart(2, "0")}`,
          name: `prototype/branch-${String(index + 1).padStart(2, "0")}`,
          description: null,
          startPage: null,
          path: `/repositories/2001/prototypes/${index + 5}/registration`,
        })),
      },
    },
  },
}

export const LastPage: Story = {
  args: {
    data: {
      ...data,
      management: {
        ...data.management,
        candidatePage: 2,
        candidatePageCount: 2,
        unlisted: [
          {
            id: "15",
            branchName: "prototype/branch-11",
            name: "prototype/branch-11",
            description: null,
            startPage: null,
            path: "/repositories/2001/prototypes/15/registration",
          },
        ],
      },
    },
  },
}

export const Local: Story = {
  args: {
    data: {
      ...data,
      newPrototypePath: null,
      prototypesPath: "/repositories/1",
      repositories: [{ id: "1", nameWithOwner: "local/example", path: "/repositories/1" }],
      repositorySelectorLabel: "Choose repository. local/example selected",
      selectedRepositoryId: "1",
      repositoryChoices: {
        ...data.repositoryChoices,
        repositories: [{ id: "1", nameWithOwner: "local/example", path: "/repositories/1" }],
      },
      management: {
        ...data.management,
        candidatePagePath: "/repositories/1/prototypes/manage",
        unlisted: data.management.unlisted.map((entry) => ({
          ...entry,
          path: `/repositories/1/prototypes/${entry.id}/registration`,
        })),
        registered: data.management.registered.map((entry) => ({
          ...entry,
          path: `/repositories/1/prototypes/${entry.id}/registration`,
        })),
      },
    },
  },
}

export const SaveFailed: Story = {
  args: { saveError: "Hub could not save these details. Your draft is unchanged." },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit details: prototype/welcome" }))
    await userEvent.type(canvas.getByRole("textbox", { name: /^Name\b/ }), " draft")
  },
}

export const ReadOnly: Story = {
  args: {
    readOnly: true,
    data: {
      ...data,
      alert: "You can view prototype details, but you do not have permission to change them.",
    },
  },
}
