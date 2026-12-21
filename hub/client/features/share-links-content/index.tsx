import { Heading, PageHeader, Stack, Text } from "@primer/react"

import type { ShareLinksContentProps } from "./types"
import "./styles.css"

export function ShareLinksContent({
  labels,
  headingRef,
  headingTrailing,
  feedback,
  externalWarning,
  externalFeedback,
  form,
  formUnavailable,
  links,
  hasLinks,
  showEmpty = true,
  listRef,
  listBusy,
  beforeLinks,
  afterLinks,
}: ShareLinksContentProps) {
  // External links get their own group only when the page also offers an internal link.
  const grouped = labels.externalHeading !== undefined
  const statusHeading = grouped ? "h3" : "h2"
  const externalLinks = (
    <>
      {externalFeedback}
      {form ||
        (formUnavailable !== undefined ? (
          formUnavailable
        ) : (
          <section className="share-links__empty">
            <Heading as={statusHeading} variant="small">
              {labels.noBuildHeading}
            </Heading>
            <Text as="p" className="share-links__empty-description">
              {labels.noBuildLabel}
            </Text>
          </section>
        ))}
      {beforeLinks}
      {hasLinks ? (
        <ul className="share-links__list" ref={listRef} aria-busy={listBusy}>
          {links}
        </ul>
      ) : showEmpty ? (
        <section className="share-links__empty">
          <Heading as={statusHeading} variant="small">
            {labels.emptyHeading}
          </Heading>
          <Text as="p" className="share-links__empty-description">
            {labels.emptyLabel}
          </Text>
        </section>
      ) : null}
      {afterLinks}
    </>
  )
  return (
    <Stack gap="normal">
      <PageHeader>
        <PageHeader.TitleArea>
          <PageHeader.Title as="h2" ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
            {labels.heading}
          </PageHeader.Title>
        </PageHeader.TitleArea>
        {headingTrailing ? <PageHeader.Actions>{headingTrailing}</PageHeader.Actions> : null}
        {labels.description ? (
          <PageHeader.Description>
            <Text as="p" size="medium" className="primer-text-muted">
              {labels.description}
            </Text>
          </PageHeader.Description>
        ) : null}
      </PageHeader>
      {feedback}
      {grouped ? (
        <section className="share-links__external" aria-label={labels.externalHeading}>
          {externalWarning}
          <div>
            <Heading as="h2" variant="small">
              {labels.externalHeading}
            </Heading>
            {labels.externalDescription ? (
              <Text as="p" className="share-links__group-description">
                {labels.externalDescription}
              </Text>
            ) : null}
          </div>
          {externalLinks}
        </section>
      ) : (
        externalLinks
      )}
    </Stack>
  )
}
