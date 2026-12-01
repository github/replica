import { useEffect, useRef, useState, type ReactNode } from "react"
import {
  AlertIcon,
  ArrowLeftIcon,
  CheckCircleIcon,
  CircleIcon,
  LightBulbIcon,
  SearchIcon,
  XCircleIcon,
  type Icon,
} from "@primer/octicons-react"
import {
  Button,
  FormControl,
  Heading,
  Label,
  Pagination,
  Text,
  TextInput,
  Textarea,
  Timeline,
  Tooltip,
} from "@primer/react-brand"

import { HubAlert } from "@components/hub-alert"
import { HubCounter } from "@components/hub-counter"
import { HubEmptyState } from "@components/hub-empty-state"
import { HubIconButton } from "@components/hub-icon-button"
import { HubSwitch } from "@components/hub-switch"
import { HubUserAvatar } from "@components/hub-user-avatar"
import { HubVisuallyHidden } from "@components/hub-visually-hidden"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import {
  fitsLearningGuidanceLimit,
  guidanceLimitMessage,
} from "@utils/fits-learning-guidance-limit"
import { ReviewRelativeTime } from "@features/review-relative-time"
import { diffWords } from "@utils/diff-words"

import type {
  LearningDetail,
  LearningEvidence,
  LearningOutcome,
  LearningStatus,
  LearningUpdate,
  LearningsLibraryData,
} from "./types"
import "./styles.css"

const statuses = ["suggested", "active", "rejected"] as const
const shareHint = "Read-only in every repository"

const statusLabels: Record<LearningStatus, string> = {
  suggested: "Suggested",
  active: "Active",
  rejected: "Rejected",
}

// Mirrors GitHub's pull request states so people can read status at a glance.
const statusIcons: Record<LearningStatus, Icon> = {
  suggested: LightBulbIcon,
  active: CheckCircleIcon,
  rejected: XCircleIcon,
}

const statusLabelColors = {
  suggested: "default",
  active: "green",
  rejected: "red",
} as const satisfies Record<LearningStatus, string>

const emptyMessages: Record<LearningStatus, string> = {
  suggested: "Hub suggests a learning when the same point comes up in at least two review threads.",
  active: "Accept a suggestion to share it with agents.",
  rejected: "Learnings you reject or stop using stay here so you can accept them again.",
}

const outcomeLabels: Record<LearningOutcome["result"], string> = {
  supports: "Supports the guidance",
  concern: "Possible concern",
  inconclusive: "Inconclusive",
}

// A result icon sets outcomes apart from review comments, which lead with an avatar.
const outcomeIcons: Record<LearningOutcome["result"], Icon> = {
  supports: CheckCircleIcon,
  concern: AlertIcon,
  inconclusive: CircleIcon,
}

/** Renders a learning's state icon; Brand labels need an element, not a component. */
function StatusIcon({ status, className }: { status: LearningStatus; className?: string }) {
  const Glyph = statusIcons[status]
  return <Glyph className={className} size={16} />
}

/**
 * Lists a repository's learnings by status and shows one in detail. Members browse;
 * repository administrators also decide what agents get.
 */
export function LearningsLibrary({
  data,
  authenticityToken,
  error = null,
  actions,
  notices,
}: {
  data: LearningsLibraryData
  authenticityToken: string
  /** A failed decision, shown inside the dialog that is still open. */
  error?: { error: string } | null
  /** Page-level buttons for the list's header bar. */
  actions?: ReactNode
  /** Page messages shown above the list or learning. */
  notices?: ReactNode
}) {
  const selectedId = data.selected?.id ?? null
  const previousId = useRef<string | null | undefined>(undefined)
  // Opening or closing a learning only changes the query string, so the page does not
  // move focus. Move it here so keyboard and screen-reader users land in the new view.
  useEffect(() => {
    const before = previousId.current
    previousId.current = selectedId
    if (before === undefined || before === selectedId) return
    const target = selectedId
      ? document.getElementById("learning-detail-heading")
      : (document.querySelector<HTMLElement>(`[data-learning-id="${CSS.escape(before ?? "")}"]`) ??
        document.getElementById("learning-list-heading"))
    target?.focus()
  }, [selectedId])

  return data.selected ? (
    <LearningDetailView
      // A decision changes the status or digest, which closes any open dialog. A failed
      // save changes neither, so people keep what they typed.
      key={`${data.selected.id}:${data.selected.status}:${data.selected.decision?.digest ?? ""}`}
      learning={data.selected}
      backPath={data.returnPath}
      authenticityToken={authenticityToken}
      error={error}
      notices={notices}
    />
  ) : (
    <LibraryFrame
      header={
        <>
          <Heading as="h1" size="6">
            Learnings
          </Heading>
          {actions}
        </>
      }
      notices={notices}
    >
      <LearningList data={data} />
    </LibraryFrame>
  )
}

/**
 * Puts the title and main actions in Hub's sticky page bar, like other repository pages,
 * so decisions stay in reach while people read a long learning.
 */
function LibraryFrame({
  header,
  notices,
  children,
}: {
  header: ReactNode
  notices?: ReactNode
  children: ReactNode
}) {
  return (
    <>
      <header className="repository-page-header learning-library__page-header">{header}</header>
      <div className="learning-library__page">
        {notices}
        {children}
      </div>
    </>
  )
}

function LearningList({ data }: { data: LearningsLibraryData }) {
  function pageHref(page: number) {
    const url = new URL(data.listPath, window.location.origin)
    if (page > 1) url.searchParams.set("page", String(page))
    return `${url.pathname}${url.search}`
  }
  const searchPath = new URL(data.listPath, window.location.origin).pathname

  return (
    <>
      <section className="learning-library" aria-labelledby="learning-list-heading">
        <Heading as="h2" size="5" id="learning-list-heading" tabIndex={-1}>
          Browse learnings
        </Heading>
        <div className="learning-library__toolbar">
          <nav className="learning-library__filters" aria-label="Learning status">
            {statuses.map((status) => (
              <a
                aria-current={data.status === status ? "true" : undefined}
                className="learning-library__filter"
                href={data.statusPaths[status]}
                key={status}
              >
                <StatusIcon status={status} />
                {statusLabels[status]}
                <HubCounter>{data.counts[status]}</HubCounter>
              </a>
            ))}
          </nav>
          <form action={searchPath} className="learning-library__search" method="get" role="search">
            <input type="hidden" name="status" value={data.status} />
            <FormControl fullWidth id="learning-search">
              <FormControl.Label visuallyHidden>Search learnings</FormControl.Label>
              <TextInput
                // Back and forward change the applied search without remounting the
                // list, so a new search resets what was typed.
                key={data.query}
                defaultValue={data.query}
                fullWidth
                leadingVisual={<SearchIcon />}
                maxLength={200}
                name="q"
                placeholder="Search learnings"
                type="search"
              />
            </FormControl>
          </form>
        </div>
        {data.learnings.length ? (
          <div className="learning-library__table-wrap">
            <table className="learning-library__table">
              <thead>
                <tr>
                  <th scope="col">Learning</th>
                  <th scope="col">Updated</th>
                </tr>
              </thead>
              <tbody>
                {data.learnings.map((learning) => (
                  <tr key={learning.id}>
                    <td>
                      <div className="learning-library__learning-cell">
                        <StatusIcon
                          className={`learning-library__state-icon learning-library__state-icon--${learning.status}`}
                          status={learning.status}
                        />
                        <div>
                          <a
                            className="learning-library__learning-link"
                            data-learning-id={learning.id}
                            href={learning.detailPath}
                          >
                            {learning.title}
                          </a>
                          {learning.source ? (
                            <span className="learning-library__source">
                              Shared from {learning.source}
                            </span>
                          ) : null}
                          <p>{learning.guidance}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      {learning.updatedAt ? <ReviewRelativeTime value={learning.updatedAt} /> : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <HubEmptyState
            heading={`No ${statusLabels[data.status].toLowerCase()} learnings`}
            description={data.query ? "Try another search." : emptyMessages[data.status]}
          />
        )}
        {data.pageCount > 1 ? (
          <Pagination
            aria-label="Learnings pages"
            className="learning-library__pagination"
            currentPage={data.page}
            hrefBuilder={pageHref}
            pageCount={data.pageCount}
          />
        ) : null}
      </section>
    </>
  )
}

type DialogKind = "reject" | "edit" | "retire" | "reinstate" | "apply_update" | "dismiss_update"

const dialogCopy: Record<
  DialogKind,
  { title: string; description: string; reason: string; submit: string; primary: boolean }
> = {
  reject: {
    title: "Reject suggestion",
    description: "Agents do not get rejected learnings. You can accept it later.",
    reason: "Why reject it?",
    submit: "Reject suggestion",
    primary: false,
  },
  retire: {
    title: "Reject learning",
    description: "Agents do not get rejected learnings. You can accept it later.",
    reason: "Why reject it?",
    submit: "Reject learning",
    primary: false,
  },
  edit: {
    title: "Edit learning",
    description: "Agents get the new wording. The decision history keeps your reason.",
    reason: "Why change it?",
    submit: "Save changes",
    primary: true,
  },
  reinstate: {
    title: "Accept learning",
    description: "Agents get this learning again.",
    reason: "Why accept it now?",
    submit: "Accept learning",
    primary: true,
  },
  apply_update: {
    title: "Apply update",
    description: "Agents get this wording. You can change it before applying.",
    reason: "Why apply it?",
    submit: "Apply update",
    primary: true,
  },
  dismiss_update: {
    title: "Dismiss suggested update",
    description: "Copilot suggests it again only when new Builds show the issue.",
    reason: "Why dismiss it?",
    submit: "Dismiss",
    primary: false,
  },
}

function LearningDetailView({
  learning,
  backPath,
  authenticityToken,
  error,
  notices,
}: {
  learning: LearningDetail
  backPath: string
  authenticityToken: string
  error: { error: string } | null
  notices?: ReactNode
}) {
  const [opened, setDialog] = useState<{ kind: DialogKind; update?: LearningUpdate } | null>(null)
  // A decided suggested update leaves the refreshed list, so its dialog has nothing to
  // submit. A failed attempt keeps the update, and with it the person's draft.
  const dialog =
    opened?.update && !learning.updates.some(({ id }) => id === opened.update?.id) ? null : opened
  // An error from an earlier attempt does not belong to a dialog opened afterwards.
  const [staleError, setStaleError] = useState(error)
  const decision = learning.decision
  const share = learning.share
  const shareForm = useRef<HTMLFormElement>(null)
  const feedback = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error && !dialog) feedback.current?.focus()
  }, [error, dialog])

  function open(kind: DialogKind, update?: LearningUpdate) {
    setStaleError(error)
    setDialog({ kind, update })
  }

  return (
    <LibraryFrame
      header={
        <>
          <HubIconButton
            as="a"
            aria-label="Back to learnings"
            href={backPath}
            icon={ArrowLeftIcon}
            variant="invisible"
          />
          <Heading
            as="h1"
            className="learning-library__page-title"
            id="learning-detail-heading"
            size="6"
            tabIndex={-1}
          >
            {learning.title}
          </Heading>
          {decision ? (
            <div className="learning-library__page-actions">
              {learning.status === "suggested" ? (
                <>
                  <DecisionForm
                    decision="accept"
                    digest={decision.digest}
                    path={decision.path}
                    authenticityToken={authenticityToken}
                  >
                    <Button type="submit" variant="primary">
                      Accept learning
                    </Button>
                  </DecisionForm>
                  <Button type="button" variant="secondary" onClick={() => open("reject")}>
                    Reject suggestion
                  </Button>
                </>
              ) : learning.status === "active" ? (
                <>
                  <Button type="button" variant="secondary" onClick={() => open("edit")}>
                    Edit learning
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => open("retire")}>
                    Reject learning
                  </Button>
                </>
              ) : (
                <Button type="button" variant="primary" onClick={() => open("reinstate")}>
                  Accept learning
                </Button>
              )}
            </div>
          ) : null}
        </>
      }
      notices={
        <>
          {error && !dialog ? (
            <div ref={feedback} tabIndex={-1}>
              <HubAlert title={error.error} variant="critical" />
            </div>
          ) : null}
          {notices}
        </>
      }
    >
      <div className="learning-library__detail">
        <header className="learning-library__detail-header">
          <div>
            <Label
              color={statusLabelColors[learning.status]}
              leadingVisual={<StatusIcon status={learning.status} />}
            >
              {statusLabels[learning.status]}
            </Label>
            {learning.source ? (
              <Text as="p" className="learning-library__shared-source" size="200" variant="muted">
                Shared from {learning.source} · Read-only in this repository.
              </Text>
            ) : null}
            <Text as="p" className="learning-library__guidance">
              {learning.guidance}
            </Text>
            {learning.facts.length ? (
              <ul className="learning-library__facts">
                {learning.facts.map((fact) => (
                  <li key={fact}>{fact}</li>
                ))}
              </ul>
            ) : null}
          </div>
          {share ? (
            <form
              action={share.path}
              className="learning-library__share"
              method="post"
              ref={shareForm}
            >
              <input type="hidden" name="authenticity_token" value={authenticityToken} />
              {!share.shared && share.digest ? (
                <input type="hidden" name="digest" value={share.digest} />
              ) : null}
              <input type="hidden" name="shared" value={String(!share.shared)} />
              {learning.status === "rejected" ? (
                <Button type="submit" variant="secondary">
                  Remove saved share
                </Button>
              ) : (
                <Tooltip direction="sw" text={shareHint} type="description">
                  <div className="learning-library__share-toggle">
                    <span id="learning-share-label">Share across Hub</span>
                    <HubSwitch
                      aria-describedby="learning-share-hint"
                      aria-labelledby="learning-share-label"
                      checked={share.shared}
                      onChange={() => shareForm.current?.requestSubmit()}
                      size="small"
                    />
                    {/* The tooltip is visual, so screen readers get the hint here. */}
                    <HubVisuallyHidden id="learning-share-hint">{shareHint}</HubVisuallyHidden>
                  </div>
                </Tooltip>
              )}
            </form>
          ) : null}
        </header>

        {learning.updates.map((update) => (
          <DetailSection
            key={update.id}
            heading="Suggested update"
            description="Later Builds kept showing the same issue, so Copilot suggested new wording."
          >
            <div className="learning-library__update-diff">
              <Text as="p" size="200">
                <strong>Issue:</strong> {update.issue}
              </Text>
              <dl className="learning-library__update-wording">
                <div>
                  <dt>Title</dt>
                  <dd>
                    <strong>{diffText(learning.title, update.title ?? learning.title)}</strong>
                  </dd>
                </div>
                <div>
                  <dt>Guidance</dt>
                  <dd>
                    <Text as="p" className="learning-library__update-content" size="200">
                      {diffText(learning.guidance, update.content)}
                    </Text>
                  </dd>
                </div>
              </dl>
            </div>
            <div className="learning-library__update-why">
              <Text as="p" size="200">
                <strong>Why:</strong> {update.reasoning}
              </Text>
              {update.support.length ? (
                <div className="learning-library__evidence-meta">
                  <span>Seen in</span>
                  {update.support.map((build) => (
                    <a href={build.path} key={build.path}>
                      {build.label}
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
            {decision ? (
              <div className="learning-library__actions">
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => open("apply_update", update)}
                >
                  Apply update
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => open("dismiss_update", update)}
                >
                  Dismiss
                </Button>
              </div>
            ) : null}
          </DetailSection>
        ))}

        {learning.reason ? (
          <div className="learning-library__reason">
            <strong>
              <XCircleIcon size={16} />
              {learning.reason.heading}
            </strong>
            <Text as="p">{learning.reason.text}</Text>
          </div>
        ) : null}

        {learning.replaces.length ? (
          <DetailSection
            heading="Accepting this replaces"
            description="Agents stop getting this guidance."
          >
            <ul className="learning-library__evidence-list">
              {learning.replaces.map((target) => (
                <li className="learning-library__evidence-item" key={target.id}>
                  <Text as="p" size="200">
                    {target.content}
                  </Text>
                </li>
              ))}
            </ul>
          </DetailSection>
        ) : null}

        {learning.evidence.length || learning.otherEvidence ? (
          <DetailSection
            heading="Supporting evidence"
            description="Feedback and notes that support this learning."
          >
            <EvidenceList evidence={learning.evidence} other={learning.otherEvidence} />
          </DetailSection>
        ) : null}

        {learning.contradictions.length || learning.otherContradictions ? (
          <DetailSection heading="Conflicting evidence">
            <EvidenceList evidence={learning.contradictions} other={learning.otherContradictions} />
          </DetailSection>
        ) : null}

        {learning.outcomes ? (
          <DetailSection
            heading="Observed outcomes"
            description="How later Builds did with this guidance."
          >
            <OutcomeList outcomes={learning.outcomes} />
            {learning.updateNeedsMoreEvidence ? (
              <Text as="p" size="200" variant="muted">
                Not enough Builds show the same issue to suggest new wording yet.
              </Text>
            ) : null}
          </DetailSection>
        ) : null}

        {learning.earlierGuidance.length ? (
          <DetailSection
            heading="Earlier guidance"
            description="What agents were told before, and how those Builds did."
          >
            {learning.earlierGuidance.map((guidance) => (
              <div className="learning-library__earlier" key={guidance.version}>
                <div className="learning-library__evidence-item">
                  <Text as="p" size="200" variant="muted">
                    Version {guidance.version}
                    {guidance.title ? ` · ${guidance.title}` : null}
                  </Text>
                  <Text as="p" className="learning-library__update-content" size="200">
                    {guidance.guidance}
                  </Text>
                </div>
                <OutcomeList outcomes={guidance.outcomes} />
              </div>
            ))}
          </DetailSection>
        ) : null}

        {learning.history.length ? (
          <DetailSection heading="Decision history">
            <Timeline fullWidth>
              {learning.history.map((entry, index) => (
                <Timeline.Item key={`${entry.label}-${entry.at ?? index}`}>
                  <span className="learning-library__history-entry">
                    <span>
                      <strong>{entry.label}</strong>
                      {entry.by ? ` by @${entry.by}` : null}
                      {entry.at ? (
                        <>
                          {" · "}
                          <ReviewRelativeTime value={entry.at} />
                        </>
                      ) : null}
                    </span>
                    {entry.reason ? (
                      <span className="learning-library__history-reason">{entry.reason}</span>
                    ) : null}
                  </span>
                </Timeline.Item>
              ))}
            </Timeline>
          </DetailSection>
        ) : null}

        {decision && dialog ? (
          <CanvasDialog
            title={dialogCopy[dialog.kind].title}
            closeLabel="Cancel"
            descriptionId="learning-decision-description"
            onClose={() => setDialog(null)}
          >
            <p id="learning-decision-description">{dialogCopy[dialog.kind].description}</p>
            {error && error !== staleError ? (
              <HubAlert title={error.error} variant="critical" layout="compact" />
            ) : null}
            <DecisionForm
              authenticityToken={authenticityToken}
              decision={dialog.kind}
              digest={dialog.update || dialog.kind === "retire" ? undefined : decision.digest}
              path={decision.path}
              proposalId={dialog.update?.id}
            >
              {dialog.kind === "edit" || dialog.kind === "apply_update" ? (
                <>
                  {/* A blank title would fall back to the suggested one, so a suggested
                    title must be kept or reworded rather than cleared. */}
                  <FormControl
                    id="learning-edit-title"
                    fullWidth
                    required={typeof dialog.update?.title === "string"}
                  >
                    <FormControl.Label>Title</FormControl.Label>
                    <TextInput
                      name="title"
                      defaultValue={dialog.update?.title ?? decision.title}
                      maxLength={120}
                      fullWidth
                      required={typeof dialog.update?.title === "string"}
                    />
                  </FormControl>
                  <FormControl id="learning-edit-content" fullWidth required>
                    <FormControl.Label>Guidance</FormControl.Label>
                    <Textarea
                      name="content"
                      defaultValue={dialog.update?.content ?? decision.content}
                      onChange={({ currentTarget }) =>
                        currentTarget.setCustomValidity(
                          fitsLearningGuidanceLimit(currentTarget.value.trim())
                            ? ""
                            : guidanceLimitMessage,
                        )
                      }
                      rows={dialog.update ? 6 : 4}
                      fullWidth
                      resize="vertical"
                      required
                    />
                  </FormControl>
                </>
              ) : null}
              <FormControl id="learning-decision-reason" fullWidth required>
                <FormControl.Label>{dialogCopy[dialog.kind].reason}</FormControl.Label>
                <Textarea
                  name="reason"
                  maxLength={500}
                  rows={3}
                  fullWidth
                  resize="vertical"
                  required
                />
              </FormControl>
              <div className="learning-library__actions">
                <Button
                  type="submit"
                  variant={dialogCopy[dialog.kind].primary ? "primary" : "secondary"}
                >
                  {dialogCopy[dialog.kind].submit}
                </Button>
                <Button type="button" variant="subtle" onClick={() => setDialog(null)}>
                  Cancel
                </Button>
              </div>
            </DecisionForm>
          </CanvasDialog>
        ) : null}
      </div>
    </LibraryFrame>
  )
}

function DetailSection({
  heading,
  description,
  children,
}: {
  heading: string
  description?: string
  children: ReactNode
}) {
  return (
    <section className="learning-library__section" aria-label={heading}>
      <div className="learning-library__section-header">
        <Heading as="h2" className="learning-library__section-heading" size="6">
          {heading}
        </Heading>
        {description ? <p>{description}</p> : null}
      </div>
      {children}
    </section>
  )
}

/**
 * Marks removed and added words so people can compare suggested wording in place.
 */
function diffText(before: string, after: string) {
  return diffWords(before, after).map((part, index) => {
    const [, leading = "", text = "", trailing = ""] = /^(\s*)(.*?)(\s*)$/su.exec(part.text) ?? []
    if (part.kind === "unchanged" || !text) return <span key={index}>{part.text}</span>

    const label = part.kind === "removed" ? "Removed: " : "Added: "
    const Mark = part.kind === "removed" ? "del" : "ins"
    return (
      <span key={index}>
        {leading}
        <Mark>
          <HubVisuallyHidden>{label}</HubVisuallyHidden>
          {text}
        </Mark>
        {trailing}
      </span>
    )
  })
}

function OutcomeList({ outcomes }: { outcomes: LearningOutcome[] }) {
  if (!outcomes.length) {
    return (
      <Text as="p" size="200" variant="muted">
        Not evaluated yet.
      </Text>
    )
  }
  return (
    <ul className="learning-library__evidence-list">
      {outcomes.map((outcome) => {
        const ResultIcon = outcomeIcons[outcome.result]
        return (
          <li className="learning-library__evidence-item" key={outcome.id}>
            <div className="learning-library__evidence-meta">
              <span
                className={`learning-library__outcome-result learning-library__outcome-result--${outcome.result}`}
              >
                <ResultIcon size={16} />
                <strong>{outcomeLabels[outcome.result]}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {outcome.reviewerConfirmed ? "Reviewer-confirmed" : "Automated assessment"}
              </span>
              <span aria-hidden="true">·</span>
              <a href={outcome.buildPath}>{outcome.buildLabel}</a>
              <span aria-hidden="true">·</span>
              <ReviewRelativeTime value={outcome.evaluatedAt} />
            </div>
            {outcome.summary ? (
              <Text as="p" size="200">
                {outcome.summary}
              </Text>
            ) : null}
            {outcome.beforeScreenshotUrl || outcome.afterScreenshotUrl ? (
              <div className="learning-library__evidence-meta">
                {outcome.beforeScreenshotUrl ? (
                  <a href={outcome.beforeScreenshotUrl} target="_blank" rel="noreferrer">
                    Before screenshot
                  </a>
                ) : null}
                {outcome.afterScreenshotUrl ? (
                  <a href={outcome.afterScreenshotUrl} target="_blank" rel="noreferrer">
                    After screenshot
                  </a>
                ) : null}
              </div>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

function EvidenceList({ evidence, other }: { evidence: LearningEvidence[]; other: string | null }) {
  return (
    <>
      {evidence.length ? (
        <ul className="learning-library__evidence-list">
          {evidence.map((item) => (
            <li className="learning-library__evidence-item" key={item.eventId}>
              <div className="learning-library__evidence-meta">
                <HubUserAvatar src={item.authorAvatarUrl} size={20} />
                <strong>@{item.authorLogin}</strong>
                <span aria-hidden="true">·</span>
                <a href={item.prototypePath}>{item.prototypeName}</a>
                <span aria-hidden="true">·</span>
                <ReviewRelativeTime value={item.createdAt} />
              </div>
              <Text as="p" size="200" variant={item.body === null ? "muted" : "default"}>
                {item.body ?? "The user deleted this comment."}
              </Text>
            </li>
          ))}
        </ul>
      ) : null}
      {other ? (
        <Text as="p" size="200" variant="muted">
          {other}
        </Text>
      ) : null}
    </>
  )
}

function DecisionForm({
  path,
  decision,
  digest,
  proposalId,
  authenticityToken,
  children,
}: {
  path: string
  decision:
    "accept" | "reject" | "retire" | "edit" | "reinstate" | "apply_update" | "dismiss_update"
  digest?: string
  proposalId?: string
  authenticityToken: string
  children: ReactNode
}) {
  return (
    <form action={path} method="post" className="learning-library__form">
      <input type="hidden" name="authenticity_token" value={authenticityToken} />
      <input type="hidden" name="decision" value={decision} />
      {digest ? <input type="hidden" name="digest" value={digest} /> : null}
      {proposalId ? <input type="hidden" name="proposalId" value={proposalId} /> : null}
      {children}
    </form>
  )
}
