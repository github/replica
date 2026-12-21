import { Button, Heading, Text, TextInput, ToggleSwitch } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { useNativeRequired } from "@hooks/use-native-required"

import type { LearningSettingsChange, LearningSettingsPageData } from "../types"
import "./styles.css"

// Budgets keep up to nine decimal places, so small limits must not round to zero.
function amount(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 9 })
}

function credits(value: string) {
  const number = Number(value)
  return `${amount(number)} ${number === 1 ? "credit" : "credits"}`
}

/** Repository administrators choose the evidence; only Hub administrators set the budget. */
export function AutomatedEvaluations({
  busy,
  data,
  onChange,
  screenshotRecord,
}: {
  busy: boolean
  data: LearningSettingsPageData
  onChange: (change: LearningSettingsChange) => void
  screenshotRecord: string | null
}) {
  const requiredInputRef = useNativeRequired<HTMLInputElement>(true)
  const limit = Number(data.monthlyBudgetCredits)
  const used = Number(data.usedCredits)
  const budgetNotSet = limit === 0
  const budgetReached = !budgetNotSet && used >= limit

  // A bar shows how much of the shared budget is gone at a glance; the label keeps
  // the exact numbers for anyone who needs them.
  const usage = budgetNotSet ? (
    <Text
      as="p"
      className="evaluation-settings__usage evaluation-settings__muted"
      id="evaluation-budget-usage"
    >
      Not set
    </Text>
  ) : (
    <div className="evaluation-settings__usage">
      <Text as="span" id="evaluation-budget-usage" className="evaluation-settings__muted">
        {amount(used)} of {credits(data.monthlyBudgetCredits)} used
      </Text>
      <meter
        aria-labelledby="evaluation-budget-usage"
        className={`evaluation-settings__meter${budgetReached ? " evaluation-settings__meter--full" : ""}`}
        max={limit}
        min={0}
        value={used}
      />
    </div>
  )

  return (
    <section className="evaluation-settings" aria-label="Automated evaluations">
      <Heading as="h2" className="evaluation-settings__heading" variant="small">
        Automated evaluations
      </Heading>
      <Text as="p" className="evaluation-settings__intro">
        When enabled, Hub checks whether your learnings are helping and suggests updates when
        needed.
      </Text>

      <section aria-label="Shared Hub budget" className="evaluation-settings__section">
        {data.changeBudget ? (
          <form
            className="evaluation-settings__row"
            method="post"
            onSubmit={(event) => {
              event.preventDefault()
              const value = new FormData(event.currentTarget).get("monthlyBudgetCredits")
              if (typeof value === "string") onChange({ monthlyBudgetCredits: value.trim() })
            }}
          >
            <label className="evaluation-settings__label" htmlFor="evaluation-budget">
              Shared Hub budget
            </label>
            <TextInput
              ref={requiredInputRef}
              aria-describedby="evaluation-budget-usage"
              className="evaluation-settings__budget-input"
              key={data.monthlyBudgetCredits}
              defaultValue={data.monthlyBudgetCredits}
              id="evaluation-budget"
              inputMode="decimal"
              name="monthlyBudgetCredits"
              required
              size="small"
            />
            <Text as="span" className="evaluation-settings__muted">
              credits per month
            </Text>
            <Button disabled={busy} size="small" type="submit">
              Save
            </Button>
            {usage}
          </form>
        ) : (
          <div className="evaluation-settings__row">
            <Text as="p" className="evaluation-settings__label">
              Shared Hub budget
            </Text>
            {usage}
          </div>
        )}
      </section>

      {budgetReached ? (
        <HubAlert
          title="Budget reached. Evaluations pause until a Hub admin raises the limit."
          variant="warning"
        />
      ) : budgetNotSet ? (
        <HubAlert title="Evaluations start once a Hub admin sets a budget." variant="info" />
      ) : null}
      {data.repositorySettings ? (
        <section
          aria-label={`Evaluations for ${data.repositoryName}`}
          className="evaluation-settings__section"
        >
          <div className="evaluation-settings__row">
            <Text as="p" className="evaluation-settings__label" id="evaluation-repository">
              Evaluate {data.repositoryName}
            </Text>
            <ToggleSwitch
              aria-labelledby="evaluation-repository"
              checked={data.repositorySettings.enabled}
              disabled={busy}
              onChange={(enabled) => onChange({ enabled })}
              size="small"
            />
          </div>
          <div className="evaluation-settings__row">
            <Text as="p" className="evaluation-settings__label" id="evaluation-screenshots">
              Allow screenshots
            </Text>
            <ToggleSwitch
              aria-describedby="evaluation-screenshots-hint"
              aria-labelledby="evaluation-screenshots"
              checked={data.repositorySettings.screenshots.allowed}
              disabled={busy || !data.repositorySettings.enabled}
              onChange={(screenshots) => onChange({ screenshots })}
              size="small"
            />
            <Text as="p" className="evaluation-settings__muted" id="evaluation-screenshots-hint">
              Agents may capture screenshots for Hub to analyze. Turning this off deletes the ones
              Hub keeps.
            </Text>
          </div>
          {screenshotRecord ? (
            <Text as="p" className="evaluation-settings__muted">
              {screenshotRecord}
            </Text>
          ) : null}
        </section>
      ) : null}
    </section>
  )
}
