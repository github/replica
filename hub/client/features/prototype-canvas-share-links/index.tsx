import { LinkExternalIcon, TrashIcon, XIcon } from "@primer/octicons-react"
import {
  Button,
  Checkbox,
  FormControl,
  Heading,
  IconButton,
  Tooltip,
  VisuallyHidden,
} from "@primer/react"
import { useEffect, useId, useRef, useState, type RefObject } from "react"

import { CopyableTextInput } from "@components/copyable-text-input"
import { HubAlert } from "@components/hub-alert"
import { HubConfirmDialog } from "@components/hub-confirm-dialog"
import { PrototypeWorkspaceBody } from "@features/prototype-workspace-body"
import { ShareLinksContent } from "@features/share-links-content"
import { ShareLinkRow } from "@features/share-link-row"
import { ShareLinksForm } from "@features/share-links-form"
import { shareCopy } from "@hooks/use-canvas-share-links/en"
import type { ShareLink, SharingState } from "@hooks/use-canvas-share-links/types"
import type { useShareFullScreenPreview } from "@hooks/use-share-full-screen-preview"
import { withControlQuery } from "@utils/prototype-controls-url/with-control-query"
import { withViewMode } from "@utils/prototype-controls-url/with-view-mode"

import { ShareControlSettings } from "./share-control-settings"
import "./styles.css"

type Props = {
  state: SharingState
  buildDetails?: Record<
    number,
    {
      commitSha: string
      author: string
      publishedAt: string
    }
  >
  currentCommit?: string
  hasLocalChanges?: boolean
  shareButtonRef: RefObject<HTMLButtonElement | null>
  onClose: () => void
  onConnect?: () => void
  onRefresh: () => void
  onCreate: (
    label: string,
    expiration: string,
    buildNumber: number,
    password?: string,
  ) => Promise<boolean>
  onDelete: (id: string) => Promise<boolean>
  onOpen: (id: string, controlsQuery?: string) => void
  onAuthorize?: () => void
  controlSettings?: {
    included: boolean
    onChange: (included: boolean) => void
    query?: string
    error?: string
    blocked?: boolean
    pending?: boolean
  }
  /** Remembers whether the internal link opens the preview without Hub's interface. */
  previewPreference?: ReturnType<typeof useShareFullScreenPreview>
}
export function ShareLinksPage({
  state,
  buildDetails,
  currentCommit,
  hasLocalChanges = false,
  shareButtonRef,
  onClose,
  onConnect,
  onRefresh,
  onCreate,
  onDelete,
  onOpen,
  controlSettings,
  previewPreference,
  onAuthorize,
}: Props) {
  const fullScreenPreviewId = useId()
  const actionDescriptionId = useId()
  const [label, setLabel] = useState("")
  const [expiration, setExpiration] = useState("seven_days")
  const [validation, setValidation] = useState("")
  const [passwordDraftKey, setPasswordDraftKey] = useState(0)
  const [now, setNow] = useState(Date.now)
  const listRef = useRef<HTMLUListElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusAfterDelete = useRef<string[] | null>(null)
  const deleteTrigger = useRef<HTMLButtonElement | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{
    id: string
    label: string
  } | null>(null)
  const prototype = state.context?.prototype
  const passwordRequirement = prototype?.shareLinkPasswordRequirement
  const passwordRequired = passwordRequirement === "required"
  const expirationOptions = shareCopy.expirations.filter(
    (option) =>
      !prototype?.shareLinkExpirationOptions ||
      prototype.shareLinkExpirationOptions.includes(option.value),
  )
  const selectedExpiration = expirationOptions.some((option) => option.value === expiration)
    ? expiration
    : (expirationOptions.find((option) => option.value === "seven_days")?.value ??
      expirationOptions[0]?.value ??
      "")
  const build = prototype?.published ? prototype.build : null
  const buildNumbers = state.context?.shareableBuilds ?? (build ? [build.number] : [])
  const noShareableBuilds = Boolean(build && !buildNumbers.length)
  const publishedVersionDiffers =
    Boolean(build && currentCommit && currentCommit !== build.commitSha) || hasLocalChanges
  const candidateUrl = build?.url
  const internalDestination =
    candidateUrl && URL.canParse(candidateUrl) ? new URL(candidateUrl) : null
  // Without a Build number, Hub opens the latest successful Build.
  internalDestination?.searchParams.delete("build")
  const internalUrl =
    internalDestination &&
    internalDestination.origin === state.context?.hubOrigin &&
    ["http:", "https:"].includes(internalDestination.protocol) &&
    !internalDestination.username &&
    !internalDestination.password
      ? internalDestination.toString()
      : null
  const canManage = prototype?.canManageShareLinks === true
  const sharingEnabled = !state.sharingDisabled && prototype?.publicSharingEnabled !== false
  const disabled = state.busy || state.loading || state.stale || !canManage || !sharingEnabled
  const controlsQuery = controlSettings?.included ? (controlSettings.query ?? "") : ""
  const controlsBlocked = Boolean(controlSettings?.blocked)
  function sharedUrl(url: string) {
    return withControlQuery(url, controlsQuery)
  }
  function sharedInternalUrl(url: string) {
    const shared = sharedUrl(url)
    return previewPreference ? withViewMode(shared, previewPreference.fullScreenPreview) : shared
  }
  function isExportUrl(url: string) {
    return new URL(url).origin !== state.context?.hubOrigin
  }
  function needsPassword(link: ShareLink) {
    return passwordRequired && !link.hasPassword && link.url !== null && isExportUrl(link.url)
  }
  const recoveryLink =
    sharingEnabled &&
    state.stale &&
    !state.loading &&
    state.created?.status === "active" &&
    Date.parse(state.created.expiresAt) > now &&
    !needsPassword(state.created) &&
    !state.links.some((link) => link.id === state.created?.id)
      ? state.created
      : null
  useEffect(() => {
    const trigger = shareButtonRef.current
    headingRef.current?.focus()
    const timer = window.setInterval(() => setNow(Date.now()), 10000)
    return () => {
      window.clearInterval(timer)
      trigger?.focus()
    }
  }, [shareButtonRef])
  useEffect(() => {
    if (state.busy || !focusAfterDelete.current) return
    const ids = focusAfterDelete.current
    focusAfterDelete.current = null
    const next = ids
      .map((id) =>
        listRef.current?.querySelector<HTMLButtonElement>(`[data-share-id="${id}"] button`),
      )
      .find((button) => button && !button.disabled)
    ;(next || headingRef.current)?.focus()
  }, [state.busy, state.links])
  async function create(buildNumber: number, password: string | null) {
    const saved = password
      ? await onCreate(label, selectedExpiration, buildNumber, password)
      : await onCreate(label, selectedExpiration, buildNumber)
    if (saved) setPasswordDraftKey((previous) => previous + 1)
  }
  async function remove(id: string) {
    const index = state.links.findIndex((link) => link.id === id)
    const neighbors = [
      ...state.links.slice(index + 1),
      ...state.links.slice(0, index).reverse(),
    ].map((link) => link.id)
    if (await onDelete(id)) {
      focusAfterDelete.current = neighbors
      const next = neighbors
        .map((id) =>
          listRef.current?.querySelector<HTMLButtonElement>(`[data-share-id="${id}"] button`),
        )
        .find((button) => button && !button.disabled)
      ;(next || headingRef.current)?.focus()
    }
  }
  function date(value: string) {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(value),
    )
  }
  return (
    <main className="canvas-share-page" aria-label={shareCopy.title}>
      {pendingDelete ? (
        <HubConfirmDialog
          title={shareCopy.deletePrompt(pendingDelete.label)}
          confirmLabel={shareCopy.deleteConfirm}
          cancelLabel={shareCopy.deleteCancel}
          returnFocusRef={deleteTrigger}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            setPendingDelete(null)
            void remove(pendingDelete.id)
          }}
        />
      ) : null}
      <PrototypeWorkspaceBody>
        <ShareLinksContent
          labels={{
            heading: shareCopy.title,
            noBuildHeading: noShareableBuilds
              ? shareCopy.noShareableBuilds
              : shareCopy.noBuildHeading,
            noBuildLabel: noShareableBuilds
              ? passwordRequirement
                ? shareCopy.noExportableBuild
                : shareCopy.noShareableBuild
              : shareCopy.noBuild,
            emptyHeading: shareCopy.emptyHeading,
            emptyLabel: shareCopy.empty,
          }}
          headingRef={headingRef}
          headingTrailing={
            <div className="canvas-share-close">
              <IconButton
                icon={XIcon}
                variant="invisible"
                aria-label={shareCopy.back}
                description={shareCopy.back}
                onClick={onClose}
              />
            </div>
          }
          feedback={
            <>
              {controlSettings ? (
                <ShareControlSettings
                  included={controlSettings.included}
                  onChange={controlSettings.onChange}
                  publishedVersionDiffers={publishedVersionDiffers}
                  disabled={state.busy || controlSettings.pending}
                  error={controlSettings.error}
                />
              ) : null}
              <section className="canvas-share-internal" aria-label={shareCopy.internal}>
                <Heading as="h2" variant="small">
                  {shareCopy.internal}
                </Heading>
                <p>{shareCopy.internalDescription}</p>
                {internalUrl && !controlsBlocked ? (
                  <>
                    <div className="share-link-item__actions canvas-share-internal-actions">
                      <CopyableTextInput
                        value={sharedInternalUrl(internalUrl)}
                        label={shareCopy.internal}
                        copyLabel={shareCopy.internalCopy}
                        copiedLabel={shareCopy.copied}
                        copyErrorLabel={shareCopy.copyError}
                      />
                      <IconButton
                        as="a"
                        href={sharedInternalUrl(internalUrl)}
                        target="_blank"
                        rel="noopener"
                        icon={LinkExternalIcon}
                        aria-label={shareCopy.internalOpen}
                        description={shareCopy.internalOpen}
                      />
                    </div>
                    {previewPreference ? (
                      <FormControl id={fullScreenPreviewId}>
                        <Checkbox
                          checked={previewPreference.fullScreenPreview}
                          onChange={(event) => previewPreference.onChange(event.target.checked)}
                        />
                        <FormControl.Label>{shareCopy.fullScreenPreview}</FormControl.Label>
                      </FormControl>
                    ) : null}
                    {previewPreference?.error ? (
                      <p role="alert">{previewPreference.error}</p>
                    ) : null}
                  </>
                ) : !internalUrl ? (
                  <p role="status">{shareCopy.internalUnavailable}</p>
                ) : null}
              </section>
              <div className="canvas-share-public-header">
                <Heading as="h2" variant="small">
                  {shareCopy.public}
                </Heading>
                <p>{passwordRequirement ? shareCopy.exportWarning : shareCopy.warning}</p>
              </div>
              {prototype && !canManage ? (
                <p role="status">
                  {prototype.canManageShareLinks === false
                    ? shareCopy.denied
                    : shareCopy.permissionUnknown}
                </p>
              ) : null}
              {!sharingEnabled ? <p role="status">{shareCopy.disabled}</p> : null}
              {state.error ? (
                <HubAlert title={state.error} variant="critical" layout="compact" />
              ) : null}
              {state.authorization && onAuthorize ? (
                <Button size="small" onClick={onAuthorize} disabled={state.busy} variant="default">
                  {shareCopy.authorize}
                </Button>
              ) : null}
              {onConnect && !state.context ? (
                <Button size="small" onClick={onConnect} variant="default">
                  {shareCopy.connect}
                </Button>
              ) : null}
            </>
          }
          form={
            buildNumbers.length > 0 && canManage && sharingEnabled ? (
              <ShareLinksForm
                key={`${state.context?.target}:${state.context?.shareableBuilds === undefined ? "legacy" : "listed"}`}
                data={{
                  buildNumbers,
                  labelLabel: shareCopy.label,
                  labelPlaceholder: shareCopy.labelPlaceholder,
                  labelMaximumBytes: 100,
                  expirationLabel: shareCopy.expiry,
                  expirationOptions,
                  submitLabel: state.busy ? shareCopy.creating : shareCopy.create,
                  ...(passwordRequirement
                    ? {
                        password: {
                          labels: {
                            ...shareCopy.passwordField,
                            hint: passwordRequired
                              ? shareCopy.passwordHint
                              : shareCopy.optionalPasswordHint,
                          },
                          required: passwordRequired,
                          minLength: 16,
                          ...(passwordRequired ? {} : { blankNote: shareCopy.blankPassword }),
                        },
                      }
                    : {}),
                }}
                passwordDraftKey={passwordDraftKey}
                label={label}
                onLabelChange={(event) => {
                  setLabel(event.target.value)
                  setValidation("")
                }}
                expiration={selectedExpiration}
                onExpirationChange={(event) => setExpiration(event.target.value)}
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!label.trim() || new TextEncoder().encode(label.trim()).length > 100) {
                    setValidation(shareCopy.labelInvalid)
                    return
                  }
                  const fields = new FormData(event.currentTarget)
                  const buildNumber = Number(fields.get("share_link[build_number]"))
                  if (!buildNumbers.includes(buildNumber)) {
                    setValidation(shareCopy.invalidBuild)
                    return
                  }
                  const password = passwordRequirement ? fields.get("share_link[password]") : null
                  if (password !== null && typeof password !== "string") {
                    setValidation(shareCopy.invalidPassword)
                    return
                  }
                  setValidation("")
                  void create(buildNumber, password)
                }}
                disabled={disabled}
                fieldsDisabled={state.busy}
                busy={state.busy}
                error={validation}
              />
            ) : null
          }
          formUnavailable={canManage && sharingEnabled && !buildNumbers.length ? undefined : null}
          beforeLinks={
            <>
              {state.notice ? <p role="status">{state.notice}</p> : null}
              {recoveryLink?.url && !controlsBlocked ? (
                <>
                  <CopyableTextInput
                    value={
                      isExportUrl(recoveryLink.url) ? recoveryLink.url : sharedUrl(recoveryLink.url)
                    }
                    label={recoveryLink.label}
                    copyLabel={shareCopy.copy(recoveryLink.label, recoveryLink.buildNumber)}
                    copiedLabel={shareCopy.copied}
                    copyErrorLabel={shareCopy.copyError}
                  />
                  {controlSettings?.included && isExportUrl(recoveryLink.url) ? (
                    <p>{shareCopy.exportControlSettingsUnavailable}</p>
                  ) : null}
                </>
              ) : null}
              {state.loading ? <p role="status">{shareCopy.loading}</p> : null}
            </>
          }
          hasLinks={canManage && sharingEnabled && !controlsBlocked && state.links.length > 0}
          showEmpty={
            canManage && sharingEnabled && !controlsBlocked && !state.loading && !state.stale
          }
          listRef={listRef}
          listBusy={state.loading}
          links={(!canManage || !sharingEnabled || controlsBlocked ? [] : state.links).map(
            (link) => {
              const expired = Date.parse(link.expiresAt) <= now
              const isExport = link.url !== null && isExportUrl(link.url)
              const openLabel = shareCopy.open(link.label, link.buildNumber)
              const deleteLabel = shareCopy.delete(link.label, link.buildNumber)
              const unavailableLabel =
                link.status !== "active"
                  ? shareCopy.status[link.status]
                  : expired
                    ? shareCopy.expired
                    : link.url === null
                      ? shareCopy.urlUnavailable
                      : needsPassword(link)
                        ? shareCopy.passwordUnavailable
                        : undefined
              const openDisabled = disabled || unavailableLabel !== undefined
              const deleteDisabled =
                disabled || expired || !link.viewerCanRevoke || link.status === "revoking"
              const linkId = encodeURIComponent(link.id)
              const openDescriptionId = `${actionDescriptionId}-${linkId}-open`
              const deleteDescriptionId = `${actionDescriptionId}-${linkId}-delete`
              const details = buildDetails?.[link.buildNumber]
              return (
                <ShareLinkRow
                  key={link.id}
                  className={
                    build && link.buildNumber < build.number
                      ? "canvas-share-link--older-build"
                      : undefined
                  }
                  shareLink={{
                    ...link,
                    url:
                      !unavailableLabel && link.url
                        ? isExport
                          ? link.url
                          : sharedUrl(link.url)
                        : null,
                    copyHint:
                      isExport && controlSettings?.included
                        ? shareCopy.exportControlSettingsUnavailable
                        : undefined,
                    buildLabel: details ? (
                      <Tooltip
                        text={shareCopy.buildDetails(
                          details.commitSha.slice(0, 7),
                          details.author,
                          date(details.publishedAt),
                        )}
                        type="description"
                        className="canvas-share-build-tooltip"
                      >
                        <Button
                          type="button"
                          variant="invisible"
                          size="small"
                          className="canvas-share-build-reference"
                        >
                          <strong>{shareCopy.build(link.buildNumber)}</strong>
                        </Button>
                      </Tooltip>
                    ) : (
                      <strong>{shareCopy.build(link.buildNumber)}</strong>
                    ),
                    createdLabel: shareCopy.createdBy(link.createdBy.login, date(link.createdAt)),
                    expiresLabel: shareCopy.expires(date(link.expiresAt)),
                  }}
                  copyLabel={shareCopy.copy(link.label, link.buildNumber)}
                  copiedLabel={shareCopy.copied}
                  copyErrorLabel={shareCopy.copyError}
                  urlLabel={`${link.label}, Build #${link.buildNumber} URL`}
                  unavailableLabel={unavailableLabel}
                >
                  <IconButton
                    icon={LinkExternalIcon}
                    aria-label={openLabel}
                    description={openLabel}
                    title={openDisabled ? openLabel : undefined}
                    aria-describedby={openDisabled ? openDescriptionId : undefined}
                    unsafeDisableTooltip={openDisabled}
                    disabled={openDisabled}
                    onClick={() =>
                      controlsQuery && !isExport ? onOpen(link.id, controlsQuery) : onOpen(link.id)
                    }
                  />
                  {openDisabled ? (
                    <VisuallyHidden id={openDescriptionId}>{openLabel}</VisuallyHidden>
                  ) : null}
                  <IconButton
                    icon={TrashIcon}
                    variant="danger"
                    aria-label={deleteLabel}
                    description={deleteLabel}
                    title={deleteDisabled ? deleteLabel : undefined}
                    aria-describedby={deleteDisabled ? deleteDescriptionId : undefined}
                    unsafeDisableTooltip={deleteDisabled}
                    disabled={deleteDisabled}
                    onClick={(event) => {
                      deleteTrigger.current = event.currentTarget
                      setPendingDelete({ id: link.id, label: link.label })
                    }}
                  />
                  {deleteDisabled ? (
                    <VisuallyHidden id={deleteDescriptionId}>{deleteLabel}</VisuallyHidden>
                  ) : null}
                </ShareLinkRow>
              )
            },
          )}
          afterLinks={
            <div className="canvas-share-list-actions">
              {canManage || (!state.context && !onConnect) ? (
                <Button
                  size="small"
                  onClick={onRefresh}
                  disabled={state.busy || state.loading}
                  variant="invisible"
                >
                  {shareCopy.refresh}
                </Button>
              ) : null}
            </div>
          }
        />
      </PrototypeWorkspaceBody>
    </main>
  )
}
