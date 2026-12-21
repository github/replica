import { ArrowUpRightIcon, BrowserIcon } from "@primer/octicons-react"
import { Card } from "@primer/react/experimental"

import { ScrollingScreenshot } from "@components/scrolling-screenshot"
import "@components/prototype-card/styles.css"

import { screenshotViewportStyles } from "@utils/screenshot-viewports"

import type { TemplateCardData } from "./types"
import "./styles.css"

export function TemplateCard({
  template,
  openLabel,
  unavailableLabel,
}: {
  template: TemplateCardData
  openLabel: string
  unavailableLabel: string
}) {
  return (
    <Card className="prototype-card prototype-card--gallery template-card" padding="condensed">
      <div className="prototype-card__preview" style={screenshotViewportStyles.desktop}>
        {template.screenshotSrc ? (
          <ScrollingScreenshot
            src={template.screenshotSrc}
            darkSrc={template.darkScreenshotSrc}
            alt={template.screenshotAlt ?? ""}
          />
        ) : (
          <span className="template-card__unavailable">
            <BrowserIcon size={32} />
            {unavailableLabel}
          </span>
        )}
      </div>

      <div className="template-card__body">
        <div className="template-card__heading">
          <Card.Heading className="prototype-card__branch-name" aria-label={template.name}>
            <Card.Link
              href={template.path}
              aria-label={`${openLabel}: ${template.name}`}
              fullCardHitArea
            >
              {template.name}
            </Card.Link>
          </Card.Heading>
          <ArrowUpRightIcon className="prototype-card__arrow" size={16} aria-hidden="true" />
        </div>

        <p className="template-card__description">{template.description}</p>
      </div>
    </Card>
  )
}
