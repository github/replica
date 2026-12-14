import { useId, useRef, useState } from "react"
import type { MouseEvent } from "react"

import { Button, FormControl, Heading, Pagination, Spinner, Text, TextInput } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { CanvasDialog } from "@components/prototype-canvas-dialog"

import type { PrototypeMetadataEntry, PrototypeMetadataManagementData } from "./types"

import "./styles.css"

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
  const unlistedHeadingId = useId()
  const registeredHeadingId = useId()

  const completed = saved && !saving
  const [previousCompleted, setPreviousCompleted] = useState(completed)
  if (completed !== previousCompleted) {
    setPreviousCompleted(completed)
    if (completed) setSelected(null)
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
      <div className="prototype-metadata__intro">
        <Heading as="h2" variant="medium">
          {data.heading}
        </Heading>
      </div>

      <section
        className="prototype-metadata__section"
        aria-labelledby={unlistedHeadingId}
        aria-busy={loading}
      >
        <Heading as="h3" variant="large" id={unlistedHeadingId}>
          {data.unlistedHeading}
        </Heading>
        {loading ? (
          <div className="prototype-metadata__loading" role="status">
            <Spinner size="small" srText={null} />
            <Text>{data.candidateLoadingLabel}</Text>
          </div>
        ) : loadFailed || data.candidateCheckFailed ? (
          <>
            <HubAlert title={data.candidateCheckFailedLabel} variant="warning" layout="compact" />
            {onRetry ? (
              <Button type="button" variant="default" size="small" onClick={onRetry}>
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
          />
        ) : null}
      </section>

      <section className="prototype-metadata__section" aria-labelledby={registeredHeadingId}>
        <Heading as="h3" variant="large" id={registeredHeadingId}>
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
              </li>
            ))}
          </ul>
        ) : (
          <Text as="p">{data.registeredEmptyLabel}</Text>
        )}
      </section>

      {selected ? (
        <CanvasDialog
          title={selected.registered ? data.editDialogHeading : data.addDialogHeading}
          closeLabel={data.closeDialogLabel}
          closeDisabled={saving}
          closeOnBackdropClick={false}
          onClose={() => setSelected(null)}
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
                  ref={nameInput}
                  name="prototype[name]"
                  defaultValue={selected.entry.name}
                  maxLength={data.nameMaximumLength}
                  disabled={saving}
                />
              </FormControl>

              <FormControl id={`prototype-description-${selected.entry.id}`}>
                <FormControl.Label>{data.descriptionLabel}</FormControl.Label>
                <TextInput
                  name="prototype[description]"
                  defaultValue={selected.entry.description ?? ""}
                  maxLength={data.descriptionMaximumLength}
                  disabled={saving}
                />
              </FormControl>

              <FormControl id={`prototype-start-page-${selected.entry.id}`}>
                <FormControl.Label>{data.startPageLabel}</FormControl.Label>
                <TextInput
                  name="prototype[start_page]"
                  defaultValue={selected.entry.startPage ?? ""}
                  placeholder="/"
                  disabled={saving}
                />
                <FormControl.Caption>
                  {selected.entry.startPageImported
                    ? data.startPageImportedHint
                    : data.startPageHint}
                </FormControl.Caption>
              </FormControl>

              <div className="prototype-metadata__dialog-actions">
                <Button
                  type="button"
                  variant="default"
                  size="small"
                  disabled={saving}
                  onClick={() => setSelected(null)}
                >
                  {data.cancelLabel}
                </Button>
                <Button type="submit" variant="primary" size="small" disabled={saving}>
                  {selected.registered ? data.saveLabel : data.addLabel}
                </Button>
              </div>
            </form>
          </>
        </CanvasDialog>
      ) : null}
    </section>
  )
}
