import { useState } from "react"
import type { ComponentProps } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, waitFor } from "storybook/test"

import { authenticatedHeaderData } from "@/storybook/fixtures/authenticated-header"
import { themedBuildScreenshots } from "@/storybook/fixtures/builds"
import { prototypeListing } from "@/storybook/fixtures/prototype-listing"
import { welcomePrototype } from "@/storybook/fixtures/prototypes"
import { githubEmpty, githubPrototype } from "@/storybook/fixtures/repositories"
import { mona } from "@/storybook/fixtures/users"
import { keepFormsLocal } from "@/storybook/keep-forms-local"

import { RepositoriesShowPage } from "."
import type { RepositoriesShowPageData } from "./types"

const data: RepositoriesShowPageData = {
  listing: { ...prototypeListing, matchingCount: 0 },
  ...authenticatedHeaderData,
  alert: null,
  collapseNavigationLabel: "Collapse sidebar",
  clearSearchLabel: "Clear search",
  emptyHeading: "No prototypes yet",
  emptyLabel: "No prototypes have been added to Hub yet.",
  buildPrototypeLabel: "Build prototype",
  expandNavigationLabel: "Expand sidebar",
  galleryViewLabel: "Gallery view",
  listViewLabel: "List view",
  managePrototypesLabel: "Edit prototype listings",
  managePrototypesPath: "/repositories/2001/prototypes/manage",
  prototypeColumnLabel: "Prototype",
  ownerColumnLabel: "Author",
  buildColumnLabel: "Build",
  passingLabel: "passing",
  notPassingLabel: "not passing",
  noBuildLabel: "No build yet",
  noSearchResultsHeading: "No prototypes found",
  noSearchResultsDescription:
    "Try a different search, or clear the current search to browse all prototypes.",
  navigationLabel: "Repository navigation",
  newPrototypeLabel: "Create",
  newPrototypePath: "/repositories/2001/new",
  pageTitle: "github/prototype",
  prototypes: [],
  prototypesCountLabel: "0 prototypes",
  prototypesHeading: "Prototypes",
  prototypesLabel: "Prototypes",
  prototypesPath: "/repositories/2001",
  repositories: [githubPrototype, githubEmpty],
  repositoryMenuLabel: "Repositories",
  repositorySelectorLabel: "Choose repository. github/prototype selected",
  selectedRepositoryId: "2001",
  searchLabel: "Search prototypes",
  viewLabel: "Prototype layout",
  workflowInstallation: {
    actionLabel: "Open installation pull request",
    createPath: "/repositories/2001/workflow_installation",
    description: "Open a pull request that adds the Replica workflow for prototype branches.",
    heading: "Prototype workflow file missing",
    state: "installable",
  },
}

const meta = {
  title: "Hub/Pages/Repositories/Show",
  component: RepositoriesShowPage,
  args: {
    data,
    controls: {
      query: "",
      pending: false,
      error: false,
      onQueryChange: fn(),
      onQuerySubmit: fn(),
      onAuthorChange: fn(),
      onNavigate: fn(),
      onRetry: fn(),
      loadAuthors: fn(() =>
        Promise.resolve({
          authors: [],
          nextCursor: null,
        }),
      ),
    },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof RepositoriesShowPage>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = {}

export const ReadyToBuild: Story = {
  args: {
    data: {
      ...data,
      workflowInstallation: undefined,
    },
  },
}

export const WorkflowUpdateFailed: Story = {
  args: {
    data: {
      ...data,
      alert:
        "Hub cannot safely reuse the replica/install-workflow branch. Review that branch on GitHub and resolve the conflict before trying again.",
      workflowInstallation: {
        actionLabel: "Open workflow update pull request",
        createPath: "/repositories/2001/workflow_installation",
        description:
          "The Replica build Action has changed. Review a pull request that replaces the installed workflow with the latest version.",
        heading: "Build Action update available",
        state: "updatable",
      },
    },
  },
}

export const WorkflowAlreadyCurrent: Story = {
  args: {
    data: {
      ...data,
      notice: "The Replica build Action is already up to date. No pull request is needed.",
      workflowInstallation: undefined,
    },
  },
}

export const LocalRepository: Story = {
  args: {
    data: {
      ...data,
      emptyLabel:
        "Hub checks committed local branches every minute. Add a recent branch here, or find older branches under Edit prototype listings.",
      managePrototypesLabel: "Edit prototype listings",
      managePrototypesPath: "/repositories/1/prototypes/manage",
      newPrototypePath: null,
      pageTitle: "local/example",
      repositories: [
        { id: "1", nameWithOwner: "local/example", path: "/repositories/1" },
        { id: "2", nameWithOwner: "local/another", path: "/repositories/2" },
      ],
      repositorySelectorLabel: "Choose repository. local/example selected",
      selectedRepositoryId: "1",
      workflowInstallation: undefined,
    },
  },
}

export const Single: Story = {
  args: {
    data: {
      ...data,
      prototypes: [welcomePrototype],
      prototypesCountLabel: "1 prototype",
      workflowInstallation: undefined,
    },
  },
}

export const Multiple: Story = {
  args: {
    data: {
      ...data,
      prototypes: [
        welcomePrototype,
        {
          ...welcomePrototype,
          id: "2",
          branchName: "prototype/navigation",
          name: "Navigation",
          description: "Explore a different navigation layout.",
          path: "/repositories/2001/prototypes/2",
          latestBuild: { state: "running", stateLabel: "Running" },
          reviewBuild: undefined,
          previewFallbackLabel: "No successful Build yet",
        },
      ],
      prototypesCountLabel: "2 prototypes",
    },
  },
}

export const ReadOnly: Story = {
  args: {
    data: {
      ...Multiple.args!.data!,
      managePrototypesPath: undefined,
      newPrototypePath: null,
      workflowInstallation: undefined,
    },
  },
}

const realPrototypeAuthor = {
  avatarUrl: null,
  label: "By @octocat",
  ownerLabel: "@octocat",
  url: "https://github.com/octocat",
}

const realIndexData: RepositoriesShowPageData = {
  ...data,
  authenticityToken: "",
  currentUser: { ...data.currentUser, provider: "github", avatarUrl: null },
  listing: {
    ...data.listing,
    matchingCount: 2,
    pagePath: "/repositories/00000000-0000-4000-8000-000000000101",
    authorsPath: "",
    path: "/repositories/00000000-0000-4000-8000-000000000101",
  },
  managePrototypesPath: undefined,
  newPrototypePath: null,
  noBuildLabel: "No Build yet",
  prototypesPath: "/repositories/00000000-0000-4000-8000-000000000101",
  repositories: [
    {
      id: "00000000-0000-4000-8000-000000000101",
      nameWithOwner: "github/prototype",
      path: "/repositories/00000000-0000-4000-8000-000000000101",
    },
  ],
  selectedRepositoryId: "00000000-0000-4000-8000-000000000101",
  signOutPath: "/api/auth/session/sign-out",
  workflowInstallation: undefined,
  prototypesCountLabel: "2 prototypes",
  prototypes: [
    {
      ...welcomePrototype,
      id: "00000000-0000-4000-8000-000000000201",
      branchName: "prototype/welcome",
      description: "Explore a new welcome page.",
      path: "/repositories/00000000-0000-4000-8000-000000000101/prototypes/00000000-0000-4000-8000-000000000201",
      latestBuild: { state: "failed", stateLabel: "Failed" },
      author: realPrototypeAuthor,
    },
    {
      ...welcomePrototype,
      id: "00000000-0000-4000-8000-000000000202",
      branchName: "prototype/navigation",
      name: "Navigation",
      description: "Explore a different navigation layout.",
      path: null,
      reviewBuild: undefined,
      latestBuild: undefined,
      previewFallbackLabel: "No preview available",
      author: realPrototypeAuthor,
    },
  ],
}

export const RealIndex: Story = {
  args: {
    data: realIndexData,
  },
}

export const RealIndexList: Story = {
  ...RealIndex,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "List view" }))
  },
}

export const RealIndexEmpty: Story = {
  ...RealIndex,
  args: {
    ...RealIndex.args,
    data: {
      ...realIndexData,
      listing: { ...realIndexData.listing, matchingCount: 0 },
      prototypes: [],
      prototypesCountLabel: "0 prototypes",
    },
  },
}

export const RealIndexSingle: Story = {
  ...RealIndex,
  args: {
    ...RealIndex.args,
    data: {
      ...realIndexData,
      listing: { ...realIndexData.listing, matchingCount: 1 },
      prototypes: realIndexData.prototypes.slice(0, 1),
      prototypesCountLabel: "1 prototype",
    },
  },
}

export const ThemedScreenshot: Story = {
  args: {
    data: {
      ...realIndexData,
      listing: { ...realIndexData.listing, matchingCount: 1 },
      prototypesCountLabel: "1 prototype",
      prototypes: [
        {
          ...realIndexData.prototypes[0]!,
          reviewBuild: {
            number: 1,
            screenshotAlt: "Welcome prototype, Build 1",
            screenshotSrc: themedBuildScreenshots.desktopScreenshotUrl,
            darkScreenshotSrc: themedBuildScreenshots.desktopDarkScreenshotUrl,
          },
        },
      ],
    },
  },
}

export const WideViewSwitching: Story = {
  ...Multiple,
  globals: { viewport: { value: "wideDesktop", isRotated: false } },
  parameters: {
    viewport: {
      options: {
        wideDesktop: {
          name: "Wide desktop",
          styles: { width: "1920px", height: "1080px" },
        },
      },
    },
  },
}

export const Searched: Story = {
  args: {
    controls: { ...meta.args.controls, query: "Navigation" },
    data: {
      ...data,
      listing: { ...prototypeListing, query: "Navigation" },
      prototypes: [
        {
          ...welcomePrototype,
          id: "2",
          name: "Navigation",
          path: "/repositories/2001/prototypes/2",
        },
      ],
      prototypesCountLabel: "1 prototype",
    },
  },
}

export const MeSelected: Story = {
  ...Single,
  args: {
    ...Single.args,
    data: {
      ...data,
      listing: { ...prototypeListing, author: "me", authorLabel: "Me" },
      prototypes: [welcomePrototype],
      prototypesCountLabel: "1 prototype",
    },
  },
}

const monaAuthor = { ...mona, id: "77777777-7777-4777-8777-777777777777" }
const atlasAuthor = {
  id: "88888888-8888-4888-8888-888888888888",
  avatarUrl: null,
  name: "Atlas Bloom",
  login: "atlas",
}
const users = [atlasAuthor, monaAuthor]
const monaPrototypes: RepositoriesShowPageData["prototypes"] = [
  ...Array.from({ length: 24 }, (_, index) => `Onboarding layout ${index + 1}`),
  "Keyboard shortcuts",
  "Activity digest",
].map((name, index) => {
  const id = `00000000-0000-4000-8000-${String(301 + index).padStart(12, "0")}`
  return {
    ...realIndexData.prototypes[0]!,
    id,
    name,
    branchName: `prototype/${name.toLowerCase().replaceAll(" ", "-")}`,
    description: "Help contributors get started in this repository.",
    path: `${realIndexData.prototypesPath}/prototypes/${id}`,
    latestBuild: { state: "successful", stateLabel: "Successful" },
    reviewBuild: undefined,
    previewFallbackLabel: "Preview available. No screenshot was captured.",
    author: {
      avatarUrl: monaAuthor.avatarUrl,
      ownerLabel: `@${monaAuthor.login}`,
      label: `By @${monaAuthor.login}`,
      url: `https://github.com/${monaAuthor.login}`,
    },
  }
})

const atlasPrototype = {
  ...realIndexData.prototypes[1]!,
  id: "00000000-0000-4000-8000-000000000203",
  name: "Notification settings",
  branchName: "prototype/notification-settings",
  author: {
    avatarUrl: atlasAuthor.avatarUrl,
    ownerLabel: `@${atlasAuthor.login}`,
    label: `By @${atlasAuthor.login}`,
    url: `https://github.com/${atlasAuthor.login}`,
  },
}

function UserFilterStory({ data, controls }: ComponentProps<typeof RepositoriesShowPage>) {
  const [author, setAuthor] = useState(monaAuthor.id)
  const [page, setPage] = useState(2)
  const selectedUser = users.find(({ id }) => id === author)
  const allPrototypes = [...data.prototypes, atlasPrototype, ...monaPrototypes]
  const matches =
    author === "me"
      ? data.prototypes
      : selectedUser
        ? allPrototypes.filter((item) => item.author?.ownerLabel === `@${selectedUser.login}`)
        : allPrototypes
  const pageSize = 24
  const prototypes = matches.slice((page - 1) * pageSize, page * pageSize)
  const pagePath = author ? `${data.prototypesPath}?author=${author}` : data.prototypesPath
  const path = new URL(pagePath, window.location.origin)
  if (page > 1) path.searchParams.set("page", String(page))

  return (
    <RepositoriesShowPage
      data={{
        ...data,
        listing: {
          ...data.listing,
          author,
          authorLabel:
            author === "me"
              ? "Me"
              : selectedUser
                ? `@${selectedUser.login}`
                : data.listing.authorLabel,
          matchingCount: matches.length,
          page,
          pageCount: Math.ceil(matches.length / pageSize),
          pagePath,
          path: `${path.pathname}${path.search}`,
          authorsPath: `/api${data.prototypesPath}/authors`,
          copy: { ...data.listing.copy, shown: `${prototypes.length} shown` },
        },
        prototypesCountLabel: `${matches.length} ${matches.length === 1 ? "prototype" : "prototypes"}`,
        prototypes,
      }}
      controls={{
        ...controls,
        onAuthorChange: (value) => {
          setAuthor(value)
          setPage(1)
        },
        onNavigate: (href) =>
          setPage(Number(new URL(href, window.location.origin).searchParams.get("page") ?? 1)),
        loadAuthors: (query, cursor) => {
          const matches = users.filter(({ name, login }) =>
            `${name} ${login}`.toLowerCase().includes(query.toLowerCase()),
          )
          return Promise.resolve({
            authors: cursor ? matches.slice(1) : matches.slice(0, 1),
            nextCursor: !cursor && matches.length > 1 ? matches[0]!.id : null,
          })
        },
      }}
    />
  )
}

export const UserFilterSecondPage: Story = {
  args: { data: realIndexData },
  decorators: [keepFormsLocal],
  render: (args, { id }) => <UserFilterStory key={id} {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "User: @mona" }))
    await userEvent.click(canvas.getByRole("menuitemradio", { name: "All users" }))
    await canvas.findByRole("heading", { name: /^Notification settings$/ })
    await userEvent.click(canvas.getByRole("button", { name: "User: All users" }))
    await canvas.findByRole("menuitemradio", { name: /@atlas/ })
    await userEvent.click(canvas.getByRole("button", { name: /^More$/ }))
    await userEvent.click(await canvas.findByRole("menuitemradio", { name: /@mona/ }))
    await canvas.findByRole("heading", { name: /^Onboarding layout 1$/ })
    await expect(canvas.queryByRole("heading", { name: /^Navigation$/ })).not.toBeInTheDocument()
    await expect(
      canvas.queryByRole("heading", { name: /^Notification settings$/ }),
    ).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole("button", { name: /^Next$/ }))
    await canvas.findByRole("heading", { name: /^Keyboard shortcuts$/ })
    await userEvent.click(canvas.getByRole("button", { name: "User: @mona" }))
    await canvas.findByRole("menuitemradio", { name: /@atlas/ })
    await userEvent.click(canvas.getByRole("button", { name: /^More$/ }))
    await canvas.findByRole("menuitemradio", { name: /@mona/ })
    await waitFor(() =>
      expect(canvas.queryByRole("menuitemradio", { name: /@atlas/ })).not.toBeInTheDocument(),
    )
  },
}

export const Paginated: Story = {
  ...Multiple,
  args: {
    ...Multiple.args,
    data: {
      ...data,
      ...Multiple.args?.data,
      listing: {
        ...prototypeListing,
        matchingCount: 50,
        pageCount: 3,
        copy: { ...prototypeListing.copy, shown: "2 shown" },
      },
      prototypesCountLabel: "50 prototypes",
    },
  },
}

export const NoMatches: Story = {
  args: {
    data: {
      ...data,
      listing: { ...prototypeListing, author: "me", authorLabel: "Me", matchingCount: 0 },
      workflowInstallation: undefined,
    },
  },
}

export const RequestFailed: Story = {
  ...Single,
  args: {
    ...Single.args,
    controls: { ...meta.args.controls, error: true },
  },
}

export const List: Story = {
  args: {
    data: {
      ...data,
      workflowInstallation: undefined,
      prototypes: [
        welcomePrototype,
        {
          ...welcomePrototype,
          id: "2",
          name: "Navigation",
          path: "/repositories/2001/prototypes/2",
          latestBuild: { state: "failed", stateLabel: "Failed" },
          reviewBuild: undefined,
          previewFallbackLabel: "No successful preview is available.",
        },
      ],
      prototypesCountLabel: "2 prototypes",
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "List view" }))
  },
}

export const WriterWithUnlistedBranches: Story = {
  args: {
    data: {
      ...data,
      prototypes: [welcomePrototype],
      prototypesCountLabel: "1 prototype",
      workflowInstallation: undefined,
      managePrototypesLabel: "Edit prototype listings",
      managePrototypesPath: "/repositories/2001/prototypes/manage",
      addToHubLabel: "Add to Hub",
      declineBranchLabel: "Hide message",
      recentBranches: [
        {
          id: "2",
          branchName: "prototype/navigation",
          title: "You pushed prototype/navigation. Add it to Hub?",
          registrationPath: "/repositories/2001/prototypes/2/registration",
          dismissalPath: "/repositories/2001/prototypes/2/branch_banner_dismissal",
        },
      ],
    },
  },
}

export const MultipleRecentBranches: Story = {
  args: {
    data: {
      ...WriterWithUnlistedBranches.args!.data!,
      recentBranches: [
        ...WriterWithUnlistedBranches.args!.data!.recentBranches!,
        {
          id: "3",
          branchName: "prototype/welcome/accessibility-and-keyboard-navigation",
          title:
            "You pushed prototype/welcome/accessibility-and-keyboard-navigation. Add it to Hub?",
          registrationPath: "/repositories/2001/prototypes/3/registration",
          dismissalPath: "/repositories/2001/prototypes/3/branch_banner_dismissal",
        },
      ],
    },
  },
}

export const LocalWriterWithUnlistedBranches: Story = {
  args: {
    data: {
      ...data,
      managePrototypesLabel: "Edit prototype listings",
      managePrototypesPath: "/repositories/1/prototypes/manage",
      addToHubLabel: "Add to Hub",
      declineBranchLabel: "Hide message",
      recentBranches: [
        {
          id: "2",
          branchName: "prototype/field-notes",
          title: "Hub detected prototype/field-notes locally. Add it to Hub?",
          registrationPath: "/repositories/1/prototypes/2/registration",
          dismissalPath: "/repositories/1/prototypes/2/branch_banner_dismissal",
        },
        {
          id: "3",
          branchName: "prototype/signal-room",
          title: "Hub detected prototype/signal-room locally. Add it to Hub?",
          registrationPath: "/repositories/1/prototypes/3/registration",
          dismissalPath: "/repositories/1/prototypes/3/branch_banner_dismissal",
        },
      ],
      newPrototypePath: null,
      pageTitle: "local/example",
      prototypes: [
        {
          ...welcomePrototype,
          author: {
            avatarUrl: "/local-developer-avatar.svg",
            label: "by @local",
            ownerLabel: "@local",
            url: null,
          },
          path: "/repositories/1/prototypes/1",
        },
      ],
      prototypesCountLabel: "1 prototype",
      prototypesPath: "/repositories/1",
      repositories: [{ id: "1", nameWithOwner: "local/example", path: "/repositories/1" }],
      repositorySelectorLabel: "Choose repository. local/example selected",
      selectedRepositoryId: "1",
      workflowInstallation: undefined,
    },
  },
}

export const FreshLocalExample: Story = {
  args: {
    data: {
      ...LocalRepository.args!.data!,
      addToHubLabel: "Add to Hub",
      declineBranchLabel: "Hide message",
      recentBranches: [
        ...LocalWriterWithUnlistedBranches.args!.data!.recentBranches!,
        {
          id: "1",
          branchName: "prototype/welcome",
          title: "Hub detected prototype/welcome locally. Add it to Hub?",
          registrationPath: "/repositories/1/prototypes/1/registration",
          dismissalPath: "/repositories/1/prototypes/1/branch_banner_dismissal",
        },
      ],
      prototypesPath: "/repositories/1",
    },
  },
}
