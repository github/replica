import { Button, Heading, Textarea } from "@primer/react"
import { useId, useRef, useState } from "react"

import { HubAlert } from "@components/hub-alert"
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
  const detailsId = useId()
  const sending = useRef(false)
  const detailsOpener = useRef<HTMLButtonElement>(null)
  const [brief, setBrief] = useState("")
  const [templateId, setTemplateId] = useState("default")
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [details, setDetails] = useState({ change: "", audience: "", outcome: "" })
  const data = catalog.kind === "ready" ? catalog.data : null
  // After a catalog refresh, a removed template falls back without losing the brief or details.
  const selectedTemplateId = data?.templates.some((template) => template.id === templateId)
    ? templateId
    : ((data?.templates.find((template) => template.id === "default") ?? data?.templates[0])?.id ??
      templateId)
  const labels = data?.copy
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
              addDetails={detailsOpen ? labels.editDetails : labels.addDetails}
              hasSavedDetails={Object.values(details).some((value) => value.trim())}
              onAddDetails={() => setDetailsOpen(!detailsOpen)}
              addDetailsButtonRef={detailsOpener}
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
            {detailsOpen ? (
              <section className="canvas-prototype-creation__details" aria-labelledby={detailsId}>
                <Heading as="h2" id={detailsId} variant="small">
                  {labels.detailsHeading}
                </Heading>
                <p>{labels.detailsDescription}</p>
                {(
                  [
                    ["change", labels.changeLabel, labels.changePlaceholder],
                    ["audience", labels.audienceLabel, labels.audiencePlaceholder],
                    ["outcome", labels.outcomeLabel, labels.outcomePlaceholder],
                  ] as const
                ).map(([field, label, placeholder]) => (
                  <label key={field}>
                    <span>{label}</span>
                    <Textarea
                      block
                      rows={2}
                      maxLength={4000}
                      value={details[field]}
                      placeholder={placeholder}
                      onChange={(event) => {
                        setDetails({ ...details, [field]: event.target.value })
                        onChange()
                      }}
                    />
                  </label>
                ))}
                <Button
                  type="button"
                  size="small"
                  onClick={() => {
                    setDetailsOpen(false)
                    detailsOpener.current?.focus()
                  }}
                >
                  {labels.closeDetails}
                </Button>
              </section>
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
