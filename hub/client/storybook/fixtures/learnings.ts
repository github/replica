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

export const signupEvidence: LearningEvidence = {
  eventId: "ev_support_signup",
  commentId: 104,
  body: "The email field has no label, only placeholder text that disappears when I type.",
  authorLogin: "mona",
  authorAvatarUrl: null,
  prototypeName: "Signup flow",
  prototypePath: "/repositories/2001/prototypes/13",
  createdAt: "2026-10-02T14:00:00Z",
}

export const checkoutEvidence: LearningEvidence = {
  eventId: "ev_support_checkout",
  commentId: 131,
  body: "Screen readers announce this card number input as an unnamed edit field.",
  authorLogin: "hubot",
  authorAvatarUrl: null,
  prototypeName: "Checkout",
  prototypePath: "/repositories/2001/prototypes/17",
  createdAt: "2026-10-03T09:30:00Z",
}

const suggestion: LibraryLearning = {
  id: suggestionId,
  status: "suggested",
  title: "Show a visible label above every form field",
  guidance:
    "Show a visible label above every form field; never use placeholder text as the only label.",
  updatedAt: null,
  source: null,
  detailPath: `${learningsPath}?status=suggested&learning=${suggestionId}`,
}

export const suggestionDetail: LearningDetail = {
  id: suggestionId,
  status: "suggested",
  title: suggestion.title,
  guidance: suggestion.guidance,
  facts: ["Raised by 2 reviewers on 2 prototypes"],
  reason: null,
  replaces: [],
  evidence: [signupEvidence, checkoutEvidence],
  otherEvidence: null,
  contradictions: [],
  otherContradictions: null,
  history: [{ label: "Suggested", at: "2026-10-09T04:07:00Z", by: null, reason: null }],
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
  title: "Use one primary button per form",
  guidance: "Use one primary button per form, labeled with the action it takes.",
  facts: ["Edited by @mona on October 6, 2026", "Agents get this learning."],
  reason: null,
  replaces: [],
  evidence: [checkoutEvidence],
  otherEvidence: "1 more comment that Hub cannot show here",
  contradictions: [],
  otherContradictions: null,
  history: [
    { label: "Suggested", at: "2026-10-05T04:07:00Z", by: null, reason: null },
    { label: "Accepted", at: "2026-10-06T15:00:00Z", by: "mona", reason: null },
    {
      label: "Edited",
      at: "2026-10-06T15:05:00Z",
      by: "mona",
      reason: "Name the action so the rule is easier to apply.",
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
      summary: "The form kept a single primary button named for its action.",
      buildLabel: "Checkout, Build 12",
      buildPath: "/repositories/2001/prototypes/17?build=12",
      evaluatedAt: "2026-10-09T10:00:00Z",
      beforeScreenshotUrl: `/api/repositories/2001/learnings/screenshots/${"d".repeat(64)}`,
      afterScreenshotUrl: `/api/repositories/2001/learnings/screenshots/${"e".repeat(64)}`,
    },
    {
      id: "score-2",
      result: "concern",
      reviewerConfirmed: false,
      summary: "The rule did not say which button wins when a form has two equal actions.",
      buildLabel: "Signup, Build 4",
      buildPath: "/repositories/2001/prototypes/18?build=4",
      evaluatedAt: "2026-10-08T10:00:00Z",
      beforeScreenshotUrl: null,
      afterScreenshotUrl: null,
    },
    {
      id: "score-1",
      result: "inconclusive",
      reviewerConfirmed: false,
      summary: "The change did not touch a form, so the guidance did not apply.",
      buildLabel: "Checkout, Build 11",
      buildPath: "/repositories/2001/prototypes/17?build=11",
      evaluatedAt: "2026-10-07T10:00:00Z",
      beforeScreenshotUrl: null,
      afterScreenshotUrl: null,
    },
  ],
  decision: {
    path: decisionPath(activeId),
    digest: `sha256:${"b".repeat(64)}`,
    title: "Use one primary button per form",
    content: "Use one primary button per form, labeled with the action it takes.",
  },
  source: null,
  share: { path: `${learningsPath}/${activeId}/share`, shared: false },
}

export const rejectedDetail: LearningDetail = {
  id: rejectedId,
  status: "rejected",
  title: "Always open links in a new tab",
  guidance: "Always open links in a new tab so people keep their place.",
  facts: ["Rejected by @hubot on October 8, 2026"],
  reason: {
    heading: "Why it was rejected",
    text: "Only external links should open a new tab. This rule would break the back button.",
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
      reason: "Only external links should open a new tab. This rule would break the back button.",
    },
  ],
  updates: [],
  updateNeedsMoreEvidence: false,
  earlierGuidance: [],
  outcomes: null,
  decision: {
    path: decisionPath(rejectedId),
    digest: `sha256:${"c".repeat(64)}`,
    title: "Always open links in a new tab",
    content: "Always open links in a new tab so people keep their place.",
  },
  source: null,
  share: null,
}

/**
 * Builds weekday runs from Jan 1 to the story's today, with a few skipped days and one
 * failed run so the year grid shows the states people will meet.
 */
function createActivity(): LearningActivityDay[] {
  const dayMilliseconds = 24 * 60 * 60 * 1000
  const start = Date.UTC(2026, 0, 1)
  const end = Date.UTC(2026, 10, 20)
  const days: LearningActivityDay[] = []
  for (let time = start, index = 0; time <= end; time += dayMilliseconds, index += 1) {
    const weekday = new Date(time).getUTCDay()
    if (weekday === 0 || weekday === 6 || index % 9 === 4) continue
    const date = new Date(time).toISOString().slice(0, 10)
    const failed = date === "2026-10-19"
    days.push({
      date,
      runState: failed ? "failed" : "succeeded",
      startedAt: `${date}T16:30:00Z`,
      startedBy: index % 10 === 3 ? "@mona" : "the daily schedule",
      commentsAnalyzed: 2 + ((index * 7) % 13),
      commentsTagged: failed ? 0 : (index * 5) % 6,
      suggestions: failed || index % 4 ? 0 : 1 + (index % 3),
    })
  }
  return days
}

export const learningsLibrary: LearningsLibraryData = {
  activity: createActivity(),
  today: "2026-11-20",
  status: "suggested",
  counts: { suggested: 1, active: 1, rejected: 1 },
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
  learnings: [suggestion],
  selected: null,
}

export function showing(selected: LearningDetail): LearningsLibraryData {
  const listPath = learningsLibrary.statusPaths[selected.status]
  return { ...learningsLibrary, status: selected.status, listPath, returnPath: listPath, selected }
}

export const learningsPageData: Extract<LearningsPageData, { accessDenied: false }> = {
  ...authenticatedHeaderData,
  analyticsLabel: "Analytics",
  analyticsPath: "/repositories/2001/analytics",
  learningsLabel: "Learnings",
  learningsPath: "/repositories/2001/learnings",
  securityAuditLabel: "Security audit",
  securityAuditPath: "/repositories/2001/security_audit",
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
  run: null,
  agentsPath: "/repositories/2001/learnings/agents",
  evaluationsPath: "/repositories/2001/learnings/evaluations",
  loadError: null,
  identityNotice: null,
  library: learningsLibrary,
}
