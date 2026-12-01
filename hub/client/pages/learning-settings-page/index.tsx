import { ArrowLeftIcon } from "@primer/octicons-react"
import { Heading, Text } from "@primer/react-brand"

import { AutomatedEvaluations } from "./automated-evaluations"
import { HubAlert } from "@components/hub-alert"
import { HubIconButton } from "@components/hub-icon-button"
import { HubSwitch } from "@components/hub-switch"

import type {
  LearningSettingRecord,
  LearningSettingsChange,
  LearningSettingsPageData,
} from "./types"
import "./styles.css"

function changedLabel(setting: { changedBy: string | null; changedAt: string | null }) {
  if (!setting.changedAt) return null
  const date = new Date(setting.changedAt).toLocaleDateString()
  return `Last changed ${setting.changedBy ? `by @${setting.changedBy} ` : ""}on ${date}.`
}

function EvidenceSetting({
  busy,
  heading,
  hint,
  id,
  label,
  onChange,
  setting,
}: {
  busy: boolean
  heading: string
  hint: string
  id: string
  label: string
  onChange: (allowed: boolean) => void
  setting: LearningSettingRecord
}) {
  return (
    <section aria-labelledby={`${id}-heading`} className="learning-settings__section">
      <Heading as="h2" id={`${id}-heading`} size="4">
        {heading}
      </Heading>
      <div className="learning-settings__row">
        <Text as="p" className="learning-settings__label" id={id}>
          {label}
        </Text>
        <HubSwitch
          aria-describedby={`${id}-hint`}
          aria-labelledby={id}
          checked={setting.allowed}
          disabled={busy}
          onChange={onChange}
          size="small"
        />
        <Text as="p" id={`${id}-hint`} size="200" variant="muted">
          {hint}
        </Text>
      </div>
      {changedLabel(setting) ? (
        <Text as="p" size="200" variant="muted">
          {changedLabel(setting)}
        </Text>
      ) : null}
    </section>
  )
}

export function LearningSettingsPage({
  busy,
  data,
  error,
  notice,
  onChange,
}: {
  busy: boolean
  data: LearningSettingsPageData
  error: string | null
  notice: string | null
  onChange: (change: LearningSettingsChange) => void
}) {
  return (
    <section aria-labelledby="learning-settings-title" className="learning-settings">
      <header className="repository-page-header learning-settings__header">
        <HubIconButton
          as="a"
          aria-label="Back to learnings"
          href={data.learningsPath}
          icon={ArrowLeftIcon}
          variant="invisible"
        />
        <Heading as="h1" id="learning-settings-title" size="6">
          Learning settings
        </Heading>
      </header>
      <div className="learning-settings__content">
        <Text as="p" variant="muted">
          {data.repositorySettings
            ? `Choose what Hub can learn from ${data.repositoryName}.`
            : "Manage Hub’s shared evaluation budget."}
        </Text>
        {error ? <HubAlert title={error} variant="critical" /> : null}
        {notice ? <HubAlert title={notice} variant="info" /> : null}
        {data.repositorySettings ? (
          <>
            <EvidenceSetting
              busy={busy}
              heading="Review comments"
              hint="If a Hub administrator has not enabled deployment-wide consent, a repository administrator's first run request allows Hub to learn from this repository's comments. Turning this off stops future imports; accepted learnings stay available."
              id="learning-review-comments"
              label="Learn from review comments"
              onChange={(allowed) => onChange({ reviewComments: allowed })}
              setting={data.repositorySettings.reviewComments}
            />
            <EvidenceSetting
              busy={busy}
              heading="Pick & Polish notes"
              hint="Hub keeps only the feedback notes agents send, not chat messages. It can suggest learnings when the same feedback comes up more than once."
              id="learning-notes"
              label="Learn from Pick & Polish notes"
              onChange={(allowed) => onChange({ notes: allowed })}
              setting={data.repositorySettings.notes}
            />
          </>
        ) : null}
        <AutomatedEvaluations
          busy={busy}
          data={data}
          onChange={onChange}
          screenshotRecord={
            data.repositorySettings ? changedLabel(data.repositorySettings.screenshots) : null
          }
        />
      </div>
    </section>
  )
}
