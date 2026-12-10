import { WorkflowIcon } from "@primer/octicons-react"
import { Banner, Button } from "@primer/react"

import type { WorkflowInstallationData } from "./types"

/** Keeps workflow onboarding states consistent wherever repository setup is shown. */
export function WorkflowInstallation({ data }: { data: WorkflowInstallationData }) {
  const primaryAction =
    data.state === "installable" || data.state === "updatable" ? (
      <form action={data.createPath} method="post" aria-label={data.actionLabel}>
        <Button type="submit" variant="primary">
          {data.actionLabel}
        </Button>
      </form>
    ) : null
  const secondaryAction =
    data.state === "requiresWriter" && data.documentationUrl && data.documentationLabel ? (
      <Button as="a" href={data.documentationUrl} target="_blank" rel="noopener noreferrer">
        {data.documentationLabel}
      </Button>
    ) : null

  return (
    <Banner
      className="workflow-installation"
      variant="info"
      title={data.heading}
      description={data.description}
      leadingVisual={<WorkflowIcon />}
      primaryAction={primaryAction}
      secondaryAction={secondaryAction}
    />
  )
}
