import { GitBranchIcon, PencilIcon } from "@primer/octicons-react"
import { Avatar, Button, ButtonGroup, FormControl, Text, Textarea, TextInput } from "@primer/react"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import type { SubmitEvent } from "react"

import { HubAlert } from "@components/hub-alert"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { IconButton } from "@primer/react"
import { HubConfirmDialog } from "@components/hub-confirm-dialog"
import { useNativeRequired } from "@hooks/use-native-required"
import { getUserAvatarProps } from "@utils/user-avatar-props"

import type { PrototypeDetailsControls, PrototypesShowPageData } from "../types"

import "./styles.css"

export function PrototypeDescriptionDialog({
  data,
  onBranch,
  onClose,
  editing,
  onEditingChange,
  onSaveDetails,
  savingDetails = false,
  detailsError = null,
  detailsSaved = false,
}: PrototypeDetailsControls & {
  data: PrototypesShowPageData
  onBranch: () => void
  onClose: () => void
  editing: boolean
  onEditingChange: (editing: boolean) => void
}) {
  const descriptionId = useId()
  const dialog = useRef<HTMLDivElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const [returnFocusRef] = useState(() => ({
    current:
      typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null,
  }))
  const requiredNameRef = useNativeRequired(true, nameInput)
  const wasEditing = useRef(false)
  const wasSaving = useRef(savingDetails)
  const previouslySaved = useRef(detailsSaved)
  const submissionPending = useRef(false)
  const [submissionError, setSubmissionError] = useState<string | null>(null)
  const canEditDetails = Boolean(data.detailsEditPath || onSaveDetails)
  const alert = detailsError ?? submissionError ?? data.alert
  const title = editing ? (data.editDetailsHeading ?? data.prototypeName) : data.prototypeName
  const hasDescription = Boolean(data.prototypeDescription?.trim())
  const editButton =
    canEditDetails && data.editDetailsLabel ? (
      <IconButton
        icon={PencilIcon}
        size="small"
        variant="invisible"
        className="prototype-description-dialog__edit"
        aria-label={data.editDetailsLabel}
        description={data.editDetailsLabel}
        onClick={() => onEditingChange(true)}
      />
    ) : null

  useEffect(() => {
    if (editing) nameInput.current?.focus()
    else if (wasEditing.current) {
      dialog.current
        ?.querySelector<HTMLButtonElement>(".prototype-description-dialog__edit")
        ?.focus()
    }
    wasEditing.current = editing
  }, [editing])

  // Keep the enabled button and the submission guard in sync before paint.
  useLayoutEffect(() => {
    if (savingDetails) dialog.current?.focus()
    else if (wasSaving.current) nameInput.current?.focus()

    if (!savingDetails && (wasSaving.current || detailsError)) {
      submissionPending.current = false
    }
    wasSaving.current = savingDetails
  }, [savingDetails, detailsError])

  useEffect(() => {
    const saved = detailsSaved && !previouslySaved.current
    previouslySaved.current = detailsSaved
    if (saved && editing && onSaveDetails) onClose()
  }, [detailsSaved, editing, onSaveDetails, onClose])

  function submitDetails(event: SubmitEvent<HTMLFormElement>) {
    if (!onSaveDetails) return

    event.preventDefault()
    if (savingDetails || submissionPending.current) return

    const values = new FormData(event.currentTarget)
    const name = values.get("prototype[name]")
    const description = values.get("prototype[description]")
    const startPage = values.get("prototype[start_page]")
    if (
      typeof name !== "string" ||
      typeof description !== "string" ||
      typeof startPage !== "string"
    ) {
      setSubmissionError("Hub could not read the prototype details. Try again.")
      return
    }

    submissionPending.current = true
    setSubmissionError(null)
    const savedStartPage = startPage.trim() || "/"
    try {
      onSaveDetails({
        name,
        description: description.trim() || null,
        ...(savedStartPage === (data.startPage?.trim() || "/")
          ? {}
          : { startPage: savedStartPage }),
      })
    } catch {
      submissionPending.current = false
      setSubmissionError("Hub could not save the prototype details. Try again.")
    }
  }

  const alertBanner = alert ? <HubAlert variant="critical" layout="compact" title={alert} /> : null
  const editForm =
    editing && canEditDetails ? (
      <form
        id="prototype-description-edit"
        action={onSaveDetails ? undefined : data.detailsEditPath}
        method={onSaveDetails ? undefined : "post"}
        className="prototype-description-dialog__form"
        aria-busy={savingDetails}
        onSubmit={submitDetails}
      >
        {!onSaveDetails ? (
          <>
            <input type="hidden" name="_method" value="patch" />

            <input type="hidden" name="return_to" value="review" />
            {data.buildPinned && data.selectedBuild ? (
              <input type="hidden" name="build" value={data.selectedBuild.number} />
            ) : null}
          </>
        ) : null}

        <FormControl id="prototype-description-name" required>
          <FormControl.Label>{data.nameLabel}</FormControl.Label>
          <TextInput
            ref={requiredNameRef}
            name="prototype[name]"
            defaultValue={data.prototypeName}
            block
            disabled={savingDetails}
          />
        </FormControl>

        <FormControl id="prototype-description-text">
          <FormControl.Label>{data.descriptionLabel}</FormControl.Label>
          <Textarea
            name="prototype[description]"
            defaultValue={data.prototypeDescription ?? ""}
            rows={4}
            block
            resize="vertical"
            disabled={savingDetails}
          />
        </FormControl>

        <FormControl id="prototype-description-start-page">
          <FormControl.Label>{data.startPageLabel}</FormControl.Label>
          <TextInput
            name="prototype[start_page]"
            defaultValue={data.startPage ?? ""}
            placeholder="/"
            block
            disabled={savingDetails}
          />
          <FormControl.Caption>{data.startPageHint}</FormControl.Caption>
        </FormControl>

        {savingDetails ? (
          <Text as="p" size="small" role="status">
            Saving details…
          </Text>
        ) : null}
      </form>
    ) : null

  const information = (
    <>
      <div className="prototype-description-dialog__author">
        <Avatar {...getUserAvatarProps(data.author.avatarUrl)} size={32} />
        <Text as="p" size="small" className="primer-text-muted">
          {data.author.url ? <a href={data.author.url}>{data.author.label}</a> : data.author.label}
        </Text>
        {!hasDescription ? editButton : null}
      </div>

      {hasDescription ? (
        <div className="prototype-description-dialog__body">
          <div className="prototype-description-dialog__description-heading">
            <Text as="p" className="prototype-description-dialog__eyebrow">
              {data.descriptionLabel}
            </Text>
            {editButton}
          </div>
          <Text
            as="p"
            size="medium"
            id={descriptionId}
            className="prototype-description-dialog__description"
          >
            {data.prototypeDescription}
          </Text>
        </div>
      ) : null}
      <footer className="prototype-description-dialog__actions">
        <ButtonGroup>
          {data.branchSubmissionMode === "copilot" && data.newPrototypePath ? (
            <Button variant="default" leadingVisual={<GitBranchIcon />} onClick={onBranch}>
              {data.branchFromHereLabel}
            </Button>
          ) : null}
          <Button variant="primary" onClick={onClose}>
            {data.dismissInfoLabel}
          </Button>
        </ButtonGroup>
      </footer>
    </>
  )

  if (editing)
    return (
      <HubConfirmDialog
        role="dialog"
        title={title}
        confirmLabel={data.saveDetailsLabel ?? "Save details"}
        cancelLabel={data.cancelEditLabel ?? "Cancel"}
        closeLabel={data.closeInfoLabel}
        confirmVariant="primary"
        confirmDisabled={savingDetails || !canEditDetails}
        confirmBusy={savingDetails}
        confirmForm={canEditDetails ? "prototype-description-edit" : undefined}
        closeDisabled={savingDetails}
        onCancel={() => onEditingChange(false)}
        onClose={onClose}
        onEscape={() => onEditingChange(false)}
        returnFocusRef={returnFocusRef}
        dialogRef={dialog}
        initialFocusRef={nameInput}
        className="prototype-description-dialog"
        width="35rem"
      >
        {alertBanner}
        {editForm}
      </HubConfirmDialog>
    )

  return (
    <CanvasDialog
      title={title}
      role="dialog"
      returnFocusRef={returnFocusRef}
      closeLabel={data.closeInfoLabel}
      onClose={onClose}
      dialogRef={dialog}
      descriptionId={hasDescription ? descriptionId : undefined}
      width="35rem"
      className="prototype-description-dialog"
    >
      {alertBanner}
      {information}
    </CanvasDialog>
  )
}
