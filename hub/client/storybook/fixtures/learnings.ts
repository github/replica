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
  decision: {
    path: decisionPath(suggestionId),
    digest: `sha256:${"a".repeat(64)}`,
    title: "",
    content: "",
  },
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
      reason: "Name the action so the rule is easier to apply.",
    },
  ],
  decision: {
    path: decisionPath(activeId),
    digest: `sha256:${"b".repeat(64)}`,
    title: "Use one primary button per form",
    content: "Use one primary button per form, labeled with the action it takes.",
  },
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
  decision: {
    path: decisionPath(rejectedId),
    digest: `sha256:${"c".repeat(64)}`,
    title: "Always open links in a new tab",
    content: "Always open links in a new tab so people keep their place.",
  },
}

export const learningsLibrary: LearningsLibraryData = {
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
  soloNotice: null,
  localLearningSetupCommand: null,
  activity: [],
  today: "2026-11-27",
  run: null,
  runHistory: null,
  agentsPath: "/repositories/2001/learnings/agents",
  settingsPath: "/repositories/2001/learnings/settings",
  loadError: null,
  identityNotice: null,
  library: learningsLibrary,
}
