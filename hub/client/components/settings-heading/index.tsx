import type { ReactNode } from "react"

import { PageHeader, Text } from "@primer/react"

import "./styles.css"

export function SettingsHeading({
  title,
  description,
  as = "h1",
  id,
}: {
  title: string
  description?: ReactNode
  as?: "h1" | "h2"
  id?: string
}) {
  return (
    <div className="settings-heading">
      <PageHeader hasBorder>
        <PageHeader.TitleArea>
          <PageHeader.Title as={as} id={id}>
            {title}
          </PageHeader.Title>
        </PageHeader.TitleArea>
      </PageHeader>
      {description ? (
        <Text as="p" className="settings-heading__description primer-text-muted">
          {description}
        </Text>
      ) : null}
    </div>
  )
}
