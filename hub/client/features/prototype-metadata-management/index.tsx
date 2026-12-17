import { useEffect, useId, useRef, useState } from "react"
import type { MouseEvent } from "react"

import { TrashIcon, XIcon } from "@primer/octicons-react"
import { Button, FormControl, Heading, Pagination, Text, TextInput } from "@primer/react-brand"

import { HubAlert } from "@components/hub-alert"
import { HubConfirmDialog } from "@components/hub-confirm-dialog"
import { HubIconButton } from "@components/hub-icon-button"
import { HubSpinner } from "@components/hub-spinner"
import { PrototypeDeletionConsequences } from "@components/prototype-deletion-consequences"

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
        <HubIconButton
          ref={button}
          type="submit"
          icon={TrashIcon}
          size="small"
          variant="danger"
          aria-label={`${data.deleteLabel}: ${entry.branchName}`}
          title={data.deleteLabel}
          disabled={disabled}
        />
      </form>
      {confirming ? (
        <HubConfirmDialog
          title={`${data.deleteDialogHeading} ${entry.name}?`}
          confirmLabel={data.deleteConfirmLabel}
          pendingLabel={pending ? data.deletePendingLabel : undefined}
          cancelLabel={data.cancelLabel}
          returnFocusRef={button}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setSubmitted(true)
            confirmed.current = true
            form.current?.requestSubmit()
          }}
        >
          <Text as="p">{entry.branchName}</Text>
          <PrototypeDeletionConsequences
            className="prototype-metadata__consequences"
            consequences={data.deleteConsequences}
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
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const headingId = useId()
  const unlistedHeadingId = useId()
  const registeredHeadingId = useId()

  useEffect(() => {
    if (!selected) return

    if (!dialog.current?.open) dialog.current?.showModal()
    dialog.current?.querySelector<HTMLInputElement>('input[name="prototype[name]"]')?.focus()
  }, [selected])

  useEffect(() => {
    if (saved && !saving) dialog.current?.close()
  }, [saved, saving])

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
      <div className="prototype-metadata__intro">
        <Heading as="h2" size="5">
          {data.heading}
        </Heading>
      </div>

      <section
        className="prototype-metadata__section"
        aria-labelledby={unlistedHeadingId}
        aria-busy={loading}
      >
        <Heading as="h3" size="6" id={unlistedHeadingId}>
          {data.unlistedHeading}
        </Heading>
        {loading ? (
          <div className="prototype-metadata__loading" role="status">
            <HubSpinner decorative size="small" />
            <Text>{data.candidateLoadingLabel}</Text>
          </div>
        ) : loadFailed || data.candidateCheckFailed ? (
          <>
            <HubAlert title={data.candidateCheckFailedLabel} variant="warning" layout="compact" />
            {onRetry ? (
              <Button type="button" variant="secondary" size="small" onClick={onRetry}>
                {data.candidateRetryLabel}
              </Button>
            ) : null}
          </>
        ) : data.unlisted.length ? (
          <>
            <Text as="p">{data.unlistedDescription}</Text>
            <ul className="prototype-metadata__list">
              {data.unlisted.map((entry) => (
                <li className="prototype-metadata__branch" key={entry.id}>
                  <span>{entry.branchName}</span>
                  <Button
                    type="button"
                    variant="secondary"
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
          </>
        ) : (
          <Text as="p">{data.emptyLabel}</Text>
        )}

        {!loading && !loadFailed && !data.candidateCheckFailed && data.candidatePageCount > 1 ? (
          <Pagination
            pageCount={data.candidatePageCount}
            currentPage={data.candidatePage}
            aria-label={data.paginationLabel}
            hrefBuilder={(page) =>
              page === 1 ? data.candidatePagePath : `${data.candidatePagePath}?page=${page}`
            }
            labels={{
              prev: data.previousPageLabel,
              prevAriaLabel: data.previousPageAriaLabel,
              next: data.nextPageLabel,
              nextAriaLabel: data.nextPageAriaLabel,
            }}
          />
        ) : null}
      </section>

      <section className="prototype-metadata__section" aria-labelledby={registeredHeadingId}>
        <Heading as="h3" size="6" id={registeredHeadingId}>
          {data.registeredHeading}
        </Heading>
        {data.registered.length ? (
          <ul className="prototype-metadata__list">
            {data.registered.map((entry) => (
              <li className="prototype-metadata__branch" key={entry.id}>
                <span>
                  {entry.name}
                  <small>{entry.branchName}</small>
                </span>
                <span className="prototype-metadata__actions">
                  <Button
                    type="button"
                    variant="secondary"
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
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Text as="p">{data.registeredEmptyLabel}</Text>
        )}
      </section>

      <dialog
        ref={dialog}
        className="prototype-metadata__dialog"
        aria-labelledby={headingId}
        onCancel={(event) => {
          if (saving) event.preventDefault()
        }}
        onClose={() => {
          setSelected(null)
          trigger.current?.focus()
        }}
      >
        {selected ? (
          <>
            <div className="prototype-metadata__dialog-header">
              <Heading as="h2" size="6" id={headingId}>
                {selected.registered ? data.editDialogHeading : data.addDialogHeading}
              </Heading>
              <HubIconButton
                icon={XIcon}
                type="button"
                variant="invisible"
                size="small"
                aria-label={data.closeDialogLabel}
                disabled={saving}
                onClick={() => dialog.current?.close()}
              />
            </div>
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

              <FormControl id={`prototype-name-${selected.entry.id}`} fullWidth required>
                <FormControl.Label>{data.nameLabel}</FormControl.Label>
                <TextInput
                  name="prototype[name]"
                  defaultValue={selected.entry.name}
                  maxLength={data.nameMaximumLength}
                  disabled={saving}
                />
              </FormControl>

              <FormControl id={`prototype-description-${selected.entry.id}`} fullWidth>
                <FormControl.Label>{data.descriptionLabel}</FormControl.Label>
                <TextInput
                  name="prototype[description]"
                  defaultValue={selected.entry.description ?? ""}
                  maxLength={data.descriptionMaximumLength}
                  disabled={saving}
                />
              </FormControl>

              <FormControl id={`prototype-start-page-${selected.entry.id}`} fullWidth>
                <FormControl.Label>{data.startPageLabel}</FormControl.Label>
                <TextInput
                  name="prototype[start_page]"
                  defaultValue={selected.entry.startPage ?? ""}
                  placeholder="/"
                  disabled={saving}
                />
                <FormControl.Hint>
                  {selected.entry.startPageImported
                    ? data.startPageImportedHint
                    : data.startPageHint}
                </FormControl.Hint>
              </FormControl>

              <div className="prototype-metadata__dialog-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  disabled={saving}
                  onClick={() => dialog.current?.close()}
                >
                  {data.cancelLabel}
                </Button>
                <Button type="submit" variant="primary" size="small" disabled={saving}>
                  {selected.registered ? data.saveLabel : data.addLabel}
                </Button>
              </div>
            </form>
          </>
        ) : null}
      </dialog>
    </section>
  )
}
