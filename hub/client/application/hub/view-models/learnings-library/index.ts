import type {
  LearningDetail,
  LearningEvidence,
  LearningStatus,
  LearningOutcome,
  LearningsLibraryData,
  LibraryLearning,
} from "@features/learnings-library/types"
import type {
  LearningEvidenceResponse,
  LearningHistoryResponse,
  LearningOutcomeResponse,
  LearningsResponse,
} from "@application/hub/learnings-contracts/types"

// Matches GitHub's pull request list so long lists page the way people expect.
const pageSize = 25
const titleLength = 80

const changeLabels: Record<LearningHistoryResponse["decisions"][number]["change"], string> = {
  proposed: "Suggested",
  accepted: "Accepted",
  edited: "Edited",
  reinstated: "Accepted again",
  rejected: "Rejected",
  retired: "Retired",
}

type Overview = Extract<LearningsResponse, { accessDenied: false }>
type LearningRecord = Omit<LibraryLearning, "detailPath">

function count(value: number, singular: string, plural = `${singular}s`) {
  return `${value} ${value === 1 ? singular : plural}`
}

function longDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(new Date(value))
}

// Older learnings have no title, so the list leads with the start of their guidance.
function titleFrom(title: string | null, guidance: string) {
  if (title) return title
  const line = guidance.split("\n")[0]?.trim() ?? ""
  return line.length > titleLength ? `${line.slice(0, titleLength - 1).trimEnd()}…` : line
}

function unavailableGuidance(status: Overview["learnings"][number]["status"] | null) {
  return status === "damaged"
    ? "This learning's wording is unavailable because its stored record failed integrity checks."
    : status === "identity-review"
      ? "This version's wording is withheld until its reviewer identities are revalidated."
      : "This learning's wording is not available for review."
}

function recallFact(status: Overview["learnings"][number]["status"]) {
  return status === "recalled"
    ? "Agents get this learning."
    : status === "budget-excluded"
      ? "Eligible, but the preview's count or text limit leaves it out."
      : status === "damaged"
        ? "Agents do not get this learning because it failed integrity checks."
        : status === "identity-review"
          ? "Agents do not get this version until its reviewer identities are revalidated."
          : "Agents do not currently get this learning."
}

function evidence(items: LearningEvidenceResponse[], repositoryId: string): LearningEvidence[] {
  return items.map(({ prototypeId, ...item }) => ({
    ...item,
    prototypePath: `/repositories/${repositoryId}/prototypes/${prototypeId}`,
  }))
}

function buildLink(build: LearningOutcomeResponse["build"], repositoryId: string) {
  return {
    label: `${build.prototypeName}, Build ${build.number}`,
    path: `/repositories/${repositoryId}/prototypes/${build.prototypeId}?build=${build.number}`,
  }
}

/**
 * Reads each score as a plain result. A score only says something about the guidance
 * when the agent followed it, and 3 or 4 means the work went well.
 */
function outcomes(items: LearningOutcomeResponse[], repositoryId: string): LearningOutcome[] {
  function screenshot(value?: { sha256: string }) {
    return value ? `/api/repositories/${repositoryId}/learnings/screenshots/${value.sha256}` : null
  }
  return items.toReversed().map((item) => {
    const build = buildLink(item.build, repositoryId)
    return {
      id: item.id,
      result:
        item.followed !== "followed"
          ? "inconclusive"
          : item.efficiency >= 3
            ? "supports"
            : "concern",
      reviewerConfirmed: item.source === "reviewer_confirmed",
      summary: item.issue ?? item.reasoning,
      buildLabel: build.label,
      buildPath: build.path,
      evaluatedAt: item.scoredAt,
      beforeScreenshotUrl: screenshot(item.before),
      afterScreenshotUrl: screenshot(item.after),
    }
  })
}

function detailEvidence(
  source: Pick<
    LearningHistoryResponse,
    "evidence" | "otherEvidenceCount" | "contradictions" | "otherContradictionsCount"
  > | null,
  repositoryId: string,
) {
  return {
    evidence: evidence(source?.evidence ?? [], repositoryId),
    otherEvidence:
      source && source.otherEvidenceCount > 0
        ? `${count(source.otherEvidenceCount, "more evidence source")} that Hub cannot show here`
        : null,
    contradictions: evidence(source?.contradictions ?? [], repositoryId),
    otherContradictions:
      source && source.otherContradictionsCount > 0
        ? `${count(source.otherContradictionsCount, "more conflicting evidence source")} that Hub cannot show here`
        : null,
  }
}

function replacements(targets: Overview["rejected"][number]["replaces"]) {
  return targets.map((target) => ({
    id: target.id,
    content: target.content ?? "This learning's wording is not available for review.",
  }))
}

function parseStatus(value: string | null): LearningStatus | null {
  return value === "suggested" || value === "active" || value === "rejected" ? value : null
}

/**
 * Turns the Learnings overview and the address bar into one page of the library. The
 * status, search and page live in the address so the back button and shared links
 * work without extra page state.
 */
export function learningsLibrary(
  state: Overview,
  location: { pathname: string; search: string },
  history: LearningHistoryResponse | null,
): LearningsLibraryData {
  const params = new URLSearchParams(location.search)
  function record(
    entry: { id: string; title: string | null },
    status: LearningStatus,
    guidance: string,
    updatedAt: string | null,
    source: LearningRecord["source"] = null,
  ): LearningRecord {
    return {
      id: entry.id,
      status,
      title: titleFrom(entry.title, guidance),
      guidance,
      updatedAt,
      source,
    }
  }
  const records = [
    ...state.suggestions.map((entry) => record(entry, "suggested", entry.content, null)),
    ...state.learnings.map((entry) =>
      record(entry, "active", entry.content ?? unavailableGuidance(entry.status), entry.acceptedAt),
    ),
    ...(state.solo ? [] : (state.shared ?? [])).map((entry) =>
      record(
        { ...entry, id: `shared:${entry.source}:${entry.id}` },
        "active",
        entry.content ?? unavailableGuidance(null),
        entry.sharedAt,
        entry.source,
      ),
    ),
    ...state.rejected.map((entry) =>
      record(entry, "rejected", entry.content ?? unavailableGuidance(null), entry.decidedAt),
    ),
  ]
  const counts = {
    suggested: state.suggestions.length,
    active: state.learnings.length + (state.solo ? 0 : (state.shared?.length ?? 0)),
    rejected: state.rejected.length,
  }
  // Suggestions need a decision, so they lead until there are none.
  const status = parseStatus(params.get("status")) ?? (counts.suggested ? "suggested" : "active")
  const query = (params.get("q") ?? "").trim()
  const needle = query.toLocaleLowerCase()
  const matching = records.filter(
    (record) =>
      record.status === status &&
      (!needle ||
        record.title.toLocaleLowerCase().includes(needle) ||
        record.guidance.toLocaleLowerCase().includes(needle)),
  )
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize))
  const requestedPage = Number.parseInt(params.get("page") ?? "1", 10)
  const page = Number.isFinite(requestedPage) ? Math.min(Math.max(requestedPage, 1), pageCount) : 1

  function listPath(target: LearningStatus, targetPage = 1, learningId?: string) {
    const next = new URLSearchParams({ status: target })
    if (query) next.set("q", query)
    if (targetPage > 1) next.set("page", String(targetPage))
    if (learningId) next.set("learning", learningId)
    return `${location.pathname}?${next}`
  }

  const selectedId = params.get("learning")
  const selected = selectedId ? records.find((record) => record.id === selectedId) : undefined
  return {
    status,
    counts,
    statusPaths: {
      suggested: listPath("suggested"),
      active: listPath("active"),
      rejected: listPath("rejected"),
    },
    query,
    listPath: listPath(status),
    returnPath: listPath(status, page),
    page,
    pageCount,
    learnings: matching
      .slice((page - 1) * pageSize, page * pageSize)
      .map((record) => ({ ...record, detailPath: listPath(status, page, record.id) })),
    selected: selected ? detail(state, selected, history) : null,
  }
}

function detail(
  state: Overview,
  record: LearningRecord,
  history: LearningHistoryResponse | null,
): LearningDetail {
  const repositoryId = state.repository.id
  const path = `/repositories/${repositoryId}/learnings/${encodeURIComponent(record.id)}/decision`
  const canDecide = state.permissions.decide
  const suggestion = state.suggestions.find((item) => item.id === record.id)
  const sessions = (suggestion ?? history)?.sessions
  const sessionFacts =
    sessions && state.solo
      ? [
          ...(sessions.supporting
            ? [`Found in ${count(sessions.supporting, "agent session")}`]
            : []),
          ...(sessions.opposing
            ? [`Questioned in ${count(sessions.opposing, "agent session")}`]
            : []),
        ]
      : []
  const shared = {
    source: record.source,
    share: null,
    updates: [],
    updateNeedsMoreEvidence: false,
    outcomes: null,
    earlierGuidance: (history?.earlierGuidance ?? []).map((entry) => ({
      version: entry.version,
      title: entry.title,
      guidance: entry.content,
      outcomes: outcomes(entry.outcomes, repositoryId),
    })),
    id: record.id,
    status: record.status,
    title: record.title,
    guidance: record.guidance,
    reason: null,
    replaces: [],
    ...detailEvidence(suggestion ?? history, repositoryId),
    history: (history?.decisions ?? []).map((entry) => ({
      label: changeLabels[entry.change],
      at: entry.at,
      // Agents propose suggestions under service identities rather than GitHub logins.
      by: entry.by?.includes(":") ? null : entry.by,
      reason: entry.reason,
    })),
  }
  if (record.source) {
    const received = state.shared?.find((item) => `shared:${item.source}:${item.id}` === record.id)
    return {
      ...shared,
      facts: [
        ...(received
          ? [
              `Shared${received.sharedBy ? ` by @${received.sharedBy}` : ""} on ${longDate(received.sharedAt)}`,
            ]
          : []),
        "Agents in this repository don't get shared learnings yet.",
      ],
      decision: null,
    }
  }
  if (record.status === "suggested" && suggestion) {
    return {
      ...shared,
      facts: state.solo
        ? sessionFacts
        : suggestion.support
          ? [
              `Raised by ${count(suggestion.support.reviewers, "reviewer")} on ${count(
                suggestion.support.prototypes,
                "prototype",
              )}`,
            ]
          : [],
      replaces: replacements(suggestion.replaces),
      decision: canDecide
        ? { path, digest: suggestion.reviewDigest, title: "", content: "" }
        : null,
    }
  }
  const accepted = state.learnings.find((item) => item.id === record.id)
  if (record.status === "active" && accepted) {
    const receipt = history?.decisions.at(-1)
    const verb =
      receipt?.change === "edited"
        ? "Edited"
        : receipt?.change === "reinstated"
          ? "Reinstated"
          : "Accepted"
    return {
      ...shared,
      outcomes: accepted.content !== null ? outcomes(history?.outcomes ?? [], repositoryId) : null,
      updates: (accepted.content !== null ? (history?.updates ?? []) : []).map((update) => ({
        id: update.id,
        issue: update.issue,
        title: update.title,
        content: update.content,
        reasoning: update.reasoning,
        // Both scores of one Build can support a suggestion, so each Build is linked once.
        support: [
          ...new Map(
            update.support.map((build) => {
              const link = buildLink(build, repositoryId)
              return [link.path, link]
            }),
          ).values(),
        ],
      })),
      updateNeedsMoreEvidence: history?.updateNeedsMoreEvidence ?? false,
      share:
        !state.solo &&
        state.permissions.share &&
        (accepted.shared ||
          (accepted.shareable &&
            accepted.content !== null &&
            accepted.digest &&
            ["recalled", "budget-excluded"].includes(accepted.status)))
          ? {
              path: path.replace(/decision$/, "share"),
              shared: accepted.shared ?? false,
              digest: accepted.digest,
            }
          : null,
      facts: [
        ...(accepted.acceptedBy && accepted.acceptedAt
          ? [
              `${verb} by @${accepted.acceptedBy} on ${longDate(accepted.acceptedAt)}${
                verb === "Accepted" && accepted.edited ? ", with edits" : ""
              }`,
            ]
          : []),
        recallFact(accepted.status),
        ...sessionFacts,
        ...(accepted.shared
          ? [
              accepted.shareable
                ? "Shared across Hub"
                : "Sharing is paused because this version is no longer eligible.",
            ]
          : []),
      ],
      decision:
        canDecide && accepted.digest && accepted.content !== null
          ? {
              path,
              digest: accepted.digest,
              title: accepted.title ?? "",
              content: accepted.content,
            }
          : null,
    }
  }
  const rejected = state.rejected.find((item) => item.id === record.id)
  const verb = rejected?.state === "retired" ? "Retired" : "Rejected"
  const savedShare = !state.solo && rejected?.shared
  return {
    ...shared,
    share:
      savedShare && state.permissions.share
        ? { path: path.replace(/decision$/, "share"), shared: true }
        : null,
    facts: [
      ...(rejected?.decidedBy && rejected.decidedAt
        ? [`${verb} by @${rejected.decidedBy} on ${longDate(rejected.decidedAt)}`]
        : []),
      ...sessionFacts,
      ...(savedShare
        ? [
            "Other repositories cannot see this learning. A share from an earlier version is still saved.",
          ]
        : []),
    ],
    reason: rejected?.reason
      ? { heading: `Why it was ${verb.toLowerCase()}`, text: rejected.reason }
      : null,
    replaces: replacements(rejected?.replaces ?? []),
    decision:
      canDecide && rejected?.digest && rejected.content !== null
        ? {
            path,
            digest: rejected.digest,
            title: rejected.title ?? "",
            content: rejected.content,
          }
        : null,
  }
}
