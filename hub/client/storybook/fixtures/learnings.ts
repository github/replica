import type { LearningActivityDay } from "@features/learning-activity-grid/types"
import type {
  LearningDetail,
  LearningEvidence,
  LearningsLibraryData,
  LibraryLearning,
} from "@features/learnings-library/types"
import type { LearningsPageData } from "@pages/learnings-page/types"

import { authenticatedHeaderData } from "./authenticated-header"
import { githubEmpty, githubPrototype } from "./repositories"

export const learningsPath = "/repositories/2001/learnings"
const suggestionId = "mem_7eb35ba21bbe6c45a9a296b4"
export const activeId = "mem_1d9f0c2b7a4e5f6a8b9c0d1e"
export const rejectedId = "mem_3c8e1a0b9d7f6e5d4c3b2a19"

function decisionPath(id: string) {
  return `${learningsPath}/${id}/decision`
}

// The sample repository holds prototypes for Clover House, a made-up pet boarding
// business. Its screenshots live in `.storybook/preview-fixtures/clover-house/`.
export const stepsEvidence: LearningEvidence = {
  eventId: "ev_boarding_length",
  commentId: 98,
  body: "The reservation is one long page. I couldn't tell how much was left to fill in.",
  authorLogin: "mona",
  authorAvatarUrl: null,
  prototypeName: "Boarding reservation",
  prototypePath: "/repositories/2001/prototypes/13",
  createdAt: "2026-10-02T14:00:00Z",
}

export const dateErrorEvidence: LearningEvidence = {
  eventId: "ev_boarding_dates",
  commentId: 104,
  body: "I picked a check-out before check-in and only got a red border. Which date should I change?",
  authorLogin: "octocat",
  authorAvatarUrl: null,
  prototypeName: "Boarding reservation",
  prototypePath: "/repositories/2001/prototypes/13",
  createdAt: "2026-11-19T14:00:00Z",
}

export const pickupEvidence: LearningEvidence = {
  eventId: "ev_pickup_dates",
  commentId: 131,
  body: "The error only says the dates are invalid. It should tell me what to fix.",
  authorLogin: "hubot",
  authorAvatarUrl: null,
  prototypeName: "Pickup scheduling",
  prototypePath: "/repositories/2001/prototypes/17",
  createdAt: "2026-11-20T09:30:00Z",
}

export const roomEvidence: LearningEvidence = {
  eventId: "ev_boarding_room",
  commentId: 118,
  body: "I reserved the cheapest room without noticing the Garden room cost only $16 more a night.",
  authorLogin: "hubot",
  authorAvatarUrl: null,
  prototypeName: "Boarding reservation",
  prototypePath: "/repositories/2001/prototypes/13",
  createdAt: "2026-10-07T09:30:00Z",
}

function suggested(id: string, title: string, guidance: string): LibraryLearning {
  return {
    id,
    status: "suggested",
    title,
    guidance,
    updatedAt: null,
    source: null,
    detailPath: `${learningsPath}?status=suggested&learning=${id}`,
  }
}

const suggestion = suggested(
  suggestionId,
  "Say which date to fix when a stay can't be booked",
  "When dates are invalid, name the date to change and say why, instead of only marking the fields.",
)

export const suggestionDetail: LearningDetail = {
  id: suggestionId,
  status: "suggested",
  title: suggestion.title,
  guidance: suggestion.guidance,
  facts: ["Raised by 2 reviewers on 2 prototypes"],
  reason: null,
  replaces: [],
  evidence: [dateErrorEvidence, pickupEvidence],
  otherEvidence: null,
  contradictions: [],
  otherContradictions: null,
  history: [{ label: "Suggested", at: "2026-11-24T04:07:00Z", by: null, reason: null }],
  updates: [],
  updateNeedsMoreEvidence: false,
  earlierGuidance: [],
  outcomes: null,
  decision: {
    path: decisionPath(suggestionId),
    digest: `sha256:${"a".repeat(64)}`,
    title: "",
    content: "",
  },
  source: null,
  share: null,
}

export const activeDetail: LearningDetail = {
  id: activeId,
  status: "active",
  title: "Show progress in multi-step flows",
  guidance: "Show a step indicator at the top of any flow with more than one step.",
  facts: ["Edited by @mona on October 6, 2026", "Agents get this learning."],
  reason: null,
  replaces: [],
  evidence: [stepsEvidence],
  otherEvidence: "1 more evidence source that Hub cannot show here",
  contradictions: [],
  otherContradictions: null,
  history: [
    { label: "Suggested", at: "2026-10-05T04:07:00Z", by: null, reason: null },
    { label: "Accepted", at: "2026-10-06T15:00:00Z", by: "mona", reason: null },
    {
      label: "Edited",
      at: "2026-10-06T15:05:00Z",
      by: "mona",
      reason: "Say which flows need it so the rule is easier to apply.",
    },
  ],
  updates: [],
  updateNeedsMoreEvidence: false,
  earlierGuidance: [],
  outcomes: [
    {
      id: "score-3",
      result: "supports",
      reviewerConfirmed: true,
      summary: "The reservation now shows three named steps and marks the current one.",
      buildLabel: "Boarding reservation, Build 12",
      buildPath: "/repositories/2001/prototypes/13?build=12",
      evaluatedAt: "2026-11-03T10:00:00Z",
      beforeScreenshotUrl: "/prototype-preview/clover-house/reservation-before-steps.png",
      afterScreenshotUrl: "/prototype-preview/clover-house/reservation-with-steps.png",
    },
    {
      id: "score-2",
      result: "concern",
      reviewerConfirmed: false,
      summary: "The rule did not cover small screens, so the step names wrapped on a phone.",
      buildLabel: "Pickup scheduling, Build 4",
      buildPath: "/repositories/2001/prototypes/17?build=4",
      evaluatedAt: "2026-10-22T10:00:00Z",
      beforeScreenshotUrl: null,
      afterScreenshotUrl: null,
    },
    {
      id: "score-1",
      result: "inconclusive",
      reviewerConfirmed: false,
      summary: "The change only reworded one screen, so the guidance did not apply.",
      buildLabel: "Care updates, Build 7",
      buildPath: "/repositories/2001/prototypes/18?build=7",
      evaluatedAt: "2026-10-12T10:00:00Z",
      beforeScreenshotUrl: null,
      afterScreenshotUrl: null,
    },
  ],
  decision: {
    path: decisionPath(activeId),
    digest: `sha256:${"b".repeat(64)}`,
    title: "Show progress in multi-step flows",
    content: "Show a step indicator at the top of any flow with more than one step.",
  },
  source: null,
  share: {
    path: `${learningsPath}/${activeId}/share`,
    shared: false,
    digest: `sha256:${"b".repeat(64)}`,
  },
}

export const rejectedDetail: LearningDetail = {
  id: rejectedId,
  status: "rejected",
  title: "Preselect the lowest-priced room",
  guidance: "Preselect the lowest-priced room so guests can reserve faster.",
  facts: ["Rejected by @hubot on October 8, 2026"],
  reason: {
    heading: "Why it was rejected",
    text: "Guests should choose a room on purpose. A preselected room hides what the other rooms offer.",
  },
  replaces: [],
  evidence: [],
  otherEvidence: null,
  contradictions: [],
  otherContradictions: null,
  history: [
    { label: "Suggested", at: "2026-10-07T04:07:00Z", by: null, reason: null },
    {
      label: "Rejected",
      at: "2026-10-08T11:00:00Z",
      by: "hubot",
      reason:
        "Guests should choose a room on purpose. A preselected room hides what the other rooms offer.",
    },
  ],
  updates: [],
  updateNeedsMoreEvidence: false,
  earlierGuidance: [],
  outcomes: null,
  decision: {
    path: decisionPath(rejectedId),
    digest: `sha256:${"c".repeat(64)}`,
    title: "Preselect the lowest-priced room",
    content: "Preselect the lowest-priced room so guests can reserve faster.",
  },
  source: null,
  share: null,
}

export const learningsLibrary: LearningsLibraryData = {
  status: "suggested",
  counts: { suggested: 4, active: 5, rejected: 2 },
  statusPaths: {
    suggested: `${learningsPath}?status=suggested`,
    active: `${learningsPath}?status=active`,
    rejected: `${learningsPath}?status=rejected`,
  },
  query: "",
  listPath: `${learningsPath}?status=suggested`,
  returnPath: `${learningsPath}?status=suggested`,
  page: 1,
  pageCount: 1,
  learnings: [
    suggested(
      "mem_4f2a6c8e0b1d3957a8c6e402",
      "Keep the estimated total next to the Reserve button",
      "Show the running total beside the primary action so guests see the cost before they reserve.",
    ),
    suggestion,
    suggested(
      "mem_b7d51e90a3c24f68d1e07b35",
      "Repeat the stay details on the confirmation",
      "Show the pet, dates, and room again on the confirmation so guests can check them.",
    ),
    suggested(
      "mem_93a9f372c0f5e41df1f22acf",
      "Keep dropdowns the same height as text inputs",
      "Make dropdowns and text inputs the same height so a row of fields lines up.",
    ),
  ],
  selected: null,
}

export function showing(selected: LearningDetail): LearningsLibraryData {
  const listPath = learningsLibrary.statusPaths[selected.status]
  return { ...learningsLibrary, status: selected.status, listPath, returnPath: listPath, selected }
}

// Learning started in April, so earlier days stay empty. Each day below is when Hub
// found one of the sample learnings: 5 accepted, 2 rejected, and 4 still suggested.
const suggestionDays = [
  "2026-04-21",
  "2026-05-19",
  "2026-06-16",
  "2026-08-04",
  "2026-09-22",
  "2026-10-05",
  "2026-10-07",
  "2026-11-12",
  "2026-11-19",
  "2026-11-24",
  "2026-11-27",
]
const commentsPerDay = [3, 5, 2, 8, 4, 6, 1, 7, 3, 9, 4, 2]

function exampleActivity(): LearningActivityDay[] {
  const days: LearningActivityDay[] = []
  // 236 days from April 6 runs through the sample's "today", November 27.
  for (let index = 0; index < 236; index++) {
    const date = new Date(Date.UTC(2026, 3, 6 + index))
    const day = date.toISOString().slice(0, 10)
    const suggestions = suggestionDays.includes(day) ? 1 : 0
    if ([0, 6].includes(date.getUTCDay()) || (index % 8 === 3 && !suggestions)) continue

    const failed = day === "2026-10-19"
    const comments = commentsPerDay[index % commentsPerDay.length] ?? 0
    const analyzed = suggestions ? Math.max(comments, 6) : comments
    const tagged = suggestions ? Math.max(Math.ceil(analyzed / 2), 3) : Math.floor(analyzed / 2)
    days.push({
      date: day,
      runState: "aggregate",
      runs: index % 11 === 0 ? 2 : 1,
      startedAt: null,
      startedBy: null,
      commentsAnalyzed: analyzed,
      commentsTagged: failed ? 0 : tagged,
      suggestions,
    })
  }
  return days
}

export const learningsPageData: Extract<LearningsPageData, { accessDenied: false }> = {
  ...authenticatedHeaderData,
  analyticsLabel: "Analytics",
  analyticsPath: "/repositories/2001/analytics",
  learningsLabel: "Learnings",
  learningsPath: "/repositories/2001/learnings",
  securityAuditLabel: "Security audit",
  securityAuditPath: "/repositories/2001/security_audit",
  hubSettingsLabel: "Settings",
  hubSettingsPath: "/settings?repositoryId=2001",
  alert: null,
  notice: null,
  accessDenied: false,
  accessDeniedLabel: "You do not have permission to view this repository's learnings.",
  collapseNavigationLabel: "Collapse sidebar",
  expandNavigationLabel: "Expand sidebar",
  navigationLabel: "Repository navigation",
  repositoryMenuLabel: "Repositories",
  newPrototypeLabel: "New prototype",
  newPrototypePath: "/repositories/2001/new",
  pageTitle: "Learnings",
  prototypesLabel: "Prototypes",
  prototypesPath: "/repositories/2001",
  repositories: [githubPrototype, githubEmpty],
  repositorySelectorLabel: "Choose repository. github/prototype selected",
  selectedRepositoryId: "2001",
  selectedSection: "learnings",
  copilotWarning: null,
  copilotPath: null,
  firstRunNotice: null,
  soloNotice: null,
  localLearningSetupCommand: null,
  activity: exampleActivity(),
  today: "2026-11-27",
  run: null,
  agentsPath: "/repositories/2001/learnings/agents",
  settingsPath: "/repositories/2001/learnings/settings",
  loadError: null,
  identityNotice: null,
  library: learningsLibrary,
}
