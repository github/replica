import { Button, FormControl, Heading, Textarea } from "@primer/react"
import { useEffect, useId, useRef, useState } from "react"

import { HubAlert } from "@components/hub-alert"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { PrototypeBriefComposer } from "@components/prototype-brief-composer"
import { TemplatePicker } from "@components/template-picker"
import type { CreationProps } from "@utils/prototype-creation/types"

import { copy } from "./en"
import "./styles.css"

export function CanvasPrototypeCreation({
  catalog,
  busy,
  sent,
  error,
  onSubmit,
  onChange,
  onRetry,
  onConnect,
}: CreationProps) {
  const headingId = useId()
  const detailsDescriptionId = useId()
  const sending = useRef(false)
  const detailsOpener = useRef<HTMLButtonElement>(null)
  const briefField = useRef<HTMLTextAreaElement>(null)
  const firstDetailsField = useRef<HTMLTextAreaElement>(null)
  const submitter = useRef<HTMLElement | null>(null)
  const [brief, setBrief] = useState("")
  const [templateId, setTemplateId] = useState("default")
  const [details, setDetails] = useState({ change: "", audience: "", outcome: "" })
  // Edits stay in this draft until Save details; closing the dialog any other way discards them.
  const [detailsDraft, setDetailsDraft] = useState<typeof details | null>(null)
  const data = catalog.kind === "ready" ? catalog.data : null
  // After a catalog refresh, a removed template falls back without losing the brief or details.
  const selectedTemplateId = data?.templates.some((template) => template.id === templateId)
    ? templateId
    : ((data?.templates.find((template) => template.id === "default") ?? data?.templates[0])?.id ??
      templateId)
  const labels = data?.copy
  const hasSavedDetails = Object.values(details).some((value) => value.trim())

  // The disabled fieldset drops focus to the page while sending; return it to the form afterwards.
  useEffect(() => {
    if (busy || !submitter.current) return
    const previous = submitter.current
    submitter.current = null
    if (document.activeElement && document.activeElement !== document.body) return
    if (previous.isConnected && !previous.matches(":disabled")) previous.focus()
    else briefField.current?.focus()
  }, [busy])

  return (
    <section className="canvas-prototype-creation" aria-labelledby={headingId}>
      <Heading as="h1" id={headingId} variant="small">
        {labels?.heading || copy.heading}
      </Heading>

      {catalog.kind === "loading" ? <p role="status">{copy.loading}</p> : null}
      {catalog.kind === "disconnected" ? (
        <div>
          <p>{catalog.message || copy.disconnected}</p>
          <Button type="button" size="small" onClick={onConnect} variant="default">
            {copy.connect}
          </Button>
        </div>
      ) : null}
      {catalog.kind === "failed" || (data && !data.templates.length) ? (
        <HubAlert
          variant="critical"
          layout="compact"
          title={catalog.kind === "failed" ? catalog.message : copy.empty}
          action={
            <Button type="button" size="small" onClick={onRetry} variant="default">
              {copy.retry}
            </Button>
          }
        />
      ) : null}
      {data && labels && data.templates.length > 0 ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (sending.current || busy || !brief.trim()) return
            sending.current = true
            if (
              document.activeElement instanceof HTMLElement &&
              event.currentTarget.contains(document.activeElement)
            )
              submitter.current = document.activeElement
            void onSubmit({ brief, templateId: selectedTemplateId, details }).finally(() => {
              sending.current = false
            })
          }}
        >
          <fieldset disabled={busy} className="canvas-prototype-creation__fields">
            <PrototypeBriefComposer
              value={brief}
              onChange={(value) => {
                setBrief(value)
                onChange()
              }}
              label={labels.heading}
              labelledBy={headingId}
              placeholder={labels.descriptionPlaceholder}
              submitLabel={labels.submitLabel}
              addDetails={hasSavedDetails ? labels.editDetails : labels.addDetails}
              hasSavedDetails={hasSavedDetails}
              onAddDetails={() => setDetailsDraft(details)}
              addDetailsButtonRef={detailsOpener}
              inputRef={briefField}
              templatePicker={
                <TemplatePicker
                  templates={data.templates}
                  selectedId={selectedTemplateId}
                  onChange={(id) => {
                    setTemplateId(id)
                    onChange()
                  }}
                  label={labels.templateLabel}
                  unavailableLabel={labels.previewUnavailable}
                />
              }
            />
            {detailsDraft ? (
              <CanvasDialog
                title={labels.detailsHeading}
                closeLabel={labels.closeDetails}
                closeDisabled={busy}
                closeOnBackdropClick={false}
                onClose={() => setDetailsDraft(null)}
                returnFocusRef={detailsOpener}
                initialFocusRef={firstDetailsField}
                descriptionId={detailsDescriptionId}
              >
                <div className="canvas-prototype-creation__details">
                  <p id={detailsDescriptionId}>{labels.detailsDescription}</p>
                  {(
                    [
                      ["change", labels.changeLabel, labels.changePlaceholder],
                      ["audience", labels.audienceLabel, labels.audiencePlaceholder],
                      ["outcome", labels.outcomeLabel, labels.outcomePlaceholder],
                    ] as const
                  ).map(([field, label, placeholder]) => (
                    <FormControl key={field} disabled={busy}>
                      <FormControl.Label>{label}</FormControl.Label>
                      <Textarea
                        ref={field === "change" ? firstDetailsField : undefined}
                        block
                        rows={2}
                        maxLength={4000}
                        value={detailsDraft[field]}
                        placeholder={placeholder}
                        onChange={(event) =>
                          setDetailsDraft({ ...detailsDraft, [field]: event.target.value })
                        }
                      />
                    </FormControl>
                  ))}
                  <div className="canvas-prototype-creation__details-actions">
                    <Button
                      type="button"
                      variant="primary"
                      disabled={busy}
                      onClick={() => {
                        if (busy) return
                        if (
                          Object.entries(detailsDraft).some(
                            ([field, value]) => details[field as keyof typeof details] !== value,
                          )
                        ) {
                          setDetails(detailsDraft)
                          onChange()
                        }
                        setDetailsDraft(null)
                      }}
                    >
                      {labels.saveDetails}
                    </Button>
                  </div>
                </div>
              </CanvasDialog>
            ) : null}
          </fieldset>
        </form>
      ) : null}
      {error ? (
        <HubAlert
          variant="critical"
          layout="compact"
          title={error}
          action={
            <Button type="button" size="small" onClick={onRetry} variant="default">
              {copy.retry}
            </Button>
          }
        />
      ) : null}
      {busy || sent ? <p role="status">{busy ? copy.sending : copy.sent}</p> : null}
    </section>
  )
}
