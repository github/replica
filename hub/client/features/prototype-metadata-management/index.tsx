import { useId, useRef, useState } from "react"
import type { MouseEvent } from "react"

import { TrashIcon } from "@primer/octicons-react"
import {
  Button,
  FormControl,
  IconButton,
  Pagination,
  Spinner,
  Text,
  TextInput,
} from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { HubConfirmDialog } from "@components/hub-confirm-dialog"
import { PrototypeDeletionDetails } from "@components/prototype-deletion-details"
import { SettingsHeading } from "@components/settings-heading"
import { useNativeRequired } from "@hooks/use-native-required"

import type { PrototypeMetadataEntry, PrototypeMetadataManagementData } from "./types"

import "./styles.css"

/** Asks before deleting, because deletion also removes the prototype's branch. */
function DeletePrototypeButton({
  entry,
  data,
  disabled,
  saving,
  saveError,
}: {
  entry: PrototypeMetadataEntry
  data: PrototypeMetadataManagementData
  disabled: boolean
  saving: boolean
  saveError?: string | null
}) {
  const form = useRef<HTMLFormElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const confirmed = useRef(false)
  const [confirming, setConfirming] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const questionId = useId()
  const pending = submitted && saving
  return (
    <>
      <form
        ref={form}
        action={entry.path}
        method="post"
        onSubmit={(event) => {
          if (confirmed.current) {
            confirmed.current = false
            return
          }
          event.preventDefault()
          setSubmitted(false)
          setConfirming(true)
        }}
      >
        <input type="hidden" name="_method" value="delete" />
        <IconButton
          ref={button}
          type="submit"
          icon={TrashIcon}
          size="small"
          variant="danger"
          aria-label={`${data.deleteLabel}: ${entry.branchName}`}
          description={data.deleteLabel}
          disabled={disabled}
        />
      </form>
      {confirming ? (
        <HubConfirmDialog
          title={`${data.deleteDialogHeading} ${entry.name}`}
          descriptionId={questionId}
          confirmLabel={pending ? data.deletePendingLabel : data.deleteConfirmLabel}
          confirmBusy={pending}
          closeDisabled={pending}
          cancelLabel={data.cancelLabel}
          returnFocusRef={button}
          width="32rem"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setSubmitted(true)
            confirmed.current = true
            form.current?.requestSubmit()
          }}
        >
          <PrototypeDeletionDetails
            branchName={entry.branchName}
            className="prototype-metadata__consequences"
            questionId={questionId}
          />
          {submitted && !pending && saveError ? (
            <HubAlert title={saveError} variant="critical" layout="compact" />
          ) : null}
        </HubConfirmDialog>
      ) : null}
    </>
  )
}

/** Opens one branch's details in a dialog without changing Build or gallery state. */
export function PrototypeMetadataManagement({
  data,
  loading = false,
  loadFailed = false,
  onRetry,
  saving = false,
  saveError,
  saved = false,
  readOnly = false,
}: {
  data: PrototypeMetadataManagementData
  loading?: boolean
  loadFailed?: boolean
  onRetry?: () => void
  saving?: boolean
  saveError?: string | null
  saved?: boolean
  readOnly?: boolean
}) {
  const [selected, setSelected] = useState<{
    entry: PrototypeMetadataEntry
    registered: boolean
  } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const requiredNameRef = useNativeRequired(true, nameInput)
  const unlistedHeadingId = useId()
  const registeredHeadingId = useId()
  const formId = useId()
  const checkFailed = loadFailed || data.candidateCheckFailed
  const hasAvailableBranches = data.unlisted.length > 0
  const [previousSaveState, setPreviousSaveState] = useState({ saved, saving })
  if (previousSaveState.saved !== saved || previousSaveState.saving !== saving) {
    setPreviousSaveState({ saved, saving })
    if (saved && !saving) setSelected(null)
  }

  function open(
    entry: PrototypeMetadataEntry,
    registered: boolean,
    event: MouseEvent<HTMLButtonElement>,
  ) {
    trigger.current = event.currentTarget
    setSelected({ entry, registered })
  }

  return (
    <section className="prototype-metadata">
      <section
        className="prototype-metadata__section"
        aria-labelledby={unlistedHeadingId}
        aria-busy={loading}
      >
        <SettingsHeading
          as="h2"
          id={unlistedHeadingId}
          title={data.unlistedHeading}
          description={
            !loading && !checkFailed && hasAvailableBranches ? data.unlistedDescription : undefined
          }
        />
        {loading ? (
          <div className="prototype-metadata__loading" role="status">
            <Spinner size="small" srText={null} />
            <Text>{data.candidateLoadingLabel}</Text>
          </div>
        ) : checkFailed ? (
          <>
            <HubAlert title={data.candidateCheckFailedLabel} variant="warning" layout="compact" />
            {onRetry ? (
              <Button type="button" variant="default" size="small" onClick={onRetry}>
                {data.candidateRetryLabel}
              </Button>
            ) : null}
          </>
        ) : hasAvailableBranches ? (
          <ul className="prototype-metadata__list">
            {data.unlisted.map((entry) => (
              <li className="prototype-metadata__branch" key={entry.id}>
                <span>{entry.branchName}</span>
                <Button
                  type="button"
                  variant="default"
                  size="small"
                  disabled={saving || readOnly || entry.readOnly}
                  aria-label={`${data.addLabel}: ${entry.branchName}`}
                  onClick={(event: MouseEvent<HTMLButtonElement>) => open(entry, false, event)}
                >
                  {data.addLabel}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Text as="p">{data.emptyLabel}</Text>
        )}

        {!loading && !checkFailed && data.candidatePageCount > 1 ? (
          <Pagination
            pageCount={data.candidatePageCount}
            currentPage={data.candidatePage}
            aria-label={data.paginationLabel}
            hrefBuilder={(page) =>
              page === 1 ? data.candidatePagePath : `${data.candidatePagePath}?page=${page}`
            }
          />
        ) : null}
      </section>

      <section className="prototype-metadata__section" aria-labelledby={registeredHeadingId}>
        <SettingsHeading as="h2" id={registeredHeadingId} title={data.registeredHeading} />
        {data.registered.length ? (
          <ul className="prototype-metadata__list">
            {data.registered.map((entry) => (
              <li className="prototype-metadata__branch" key={entry.id}>
                <span>
                  {entry.name}
                  <small>{entry.branchName}</small>
                </span>
                <div className="prototype-metadata__actions">
                  <Button
                    type="button"
                    variant="default"
                    size="small"
                    disabled={saving || readOnly || entry.readOnly}
                    aria-label={`${data.editLabel}: ${entry.branchName}`}
                    onClick={(event: MouseEvent<HTMLButtonElement>) => open(entry, true, event)}
                  >
                    {data.editLabel}
                  </Button>
                  <DeletePrototypeButton
                    entry={entry}
                    data={data}
                    disabled={saving || readOnly || Boolean(entry.readOnly)}
                    saving={saving}
                    saveError={saveError}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Text as="p">{data.registeredEmptyLabel}</Text>
        )}
      </section>

      {selected ? (
        <HubConfirmDialog
          role="dialog"
          title={selected.registered ? data.editDialogHeading : data.addDialogHeading}
          closeLabel={data.closeDialogLabel}
          cancelLabel={data.cancelLabel}
          confirmLabel={selected.registered ? data.saveLabel : data.addLabel}
          confirmVariant="primary"
          confirmForm={formId}
          confirmDisabled={saving}
          closeDisabled={saving}
          closeOnBackdropClick={false}
          onCancel={() => setSelected(null)}
          returnFocusRef={trigger}
          initialFocusRef={nameInput}
          width="32rem"
          className="prototype-metadata__dialog"
        >
          <>
            <Text as="p">{selected.entry.branchName}</Text>
            {saveError ? <HubAlert title={saveError} variant="critical" layout="compact" /> : null}
            {selected.entry.startPageImportError ? (
              <HubAlert
                title={selected.entry.startPageImportError}
                variant="warning"
                layout="compact"
              />
            ) : null}

            <form
              id={formId}
              key={selected.entry.id}
              action={selected.entry.path}
              method="post"
              className="prototype-metadata__form"
              aria-busy={saving}
            >
              <input type="hidden" name="_method" value="patch" />
              <input
                type="hidden"
                name="prototype[start_page_was]"
                value={selected.entry.startPage ?? ""}
              />

              <FormControl id={`prototype-name-${selected.entry.id}`} required>
                <FormControl.Label>{data.nameLabel}</FormControl.Label>
                <TextInput
                  ref={requiredNameRef}
                  name="prototype[name]"
                  defaultValue={selected.entry.name}
                  maxLength={data.nameMaximumLength}
                  disabled={saving}
                  block
                />
              </FormControl>

              <FormControl id={`prototype-start-page-${selected.entry.id}`}>
                <FormControl.Label>{data.startPageLabel}</FormControl.Label>
                <TextInput
                  name="prototype[start_page]"
                  defaultValue={selected.entry.startPage ?? ""}
                  placeholder="/"
                  disabled={saving}
                  block
                />
                <FormControl.Caption>
                  {selected.entry.startPageImported
                    ? data.startPageImportedHint
                    : data.startPageHint}
                </FormControl.Caption>
              </FormControl>

              <FormControl
                id={`prototype-description-${selected.entry.id}`}
                className="prototype-metadata__description"
              >
                <FormControl.Label>{data.descriptionLabel}</FormControl.Label>
                <TextInput
                  name="prototype[description]"
                  defaultValue={selected.entry.description ?? ""}
                  maxLength={data.descriptionMaximumLength}
                  disabled={saving}
                  block
                />
              </FormControl>
            </form>
          </>
        </HubConfirmDialog>
      ) : null}
    </section>
  )
}
