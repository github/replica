import { SearchIcon } from "@primer/octicons-react"
import { CounterLabel, VisuallyHidden } from "@primer/react"
import { Blankslate } from "@primer/react/experimental"
import { useState } from "react"

import { TemplateCard } from "@components/template-card"
import { PrototypeIndexHeader } from "@features/prototype-index-header"

import type { TemplateCatalogData } from "./types"
import "./styles.css"

/** Filters the retained default-branch templates without changing the creation brief. */
export function TemplateCatalog({
  data,
  searchShortcutEnabled = true,
}: {
  data: TemplateCatalogData
  searchShortcutEnabled?: boolean
}) {
  const [query, setQuery] = useState("")
  const search = query.trim().toLowerCase()
  const templates = data.templates.filter((template) =>
    `${template.name} ${template.category} ${template.description}`.toLowerCase().includes(search),
  )

  return (
    <section className="template-catalog" aria-label={data.heading}>
      <PrototypeIndexHeader
        heading={data.heading}
        headingAs="h2"
        searchLabel={data.searchLabel}
        clearSearchLabel={data.clearSearchLabel}
        searchQuery={query}
        searchShortcutEnabled={searchShortcutEnabled}
        onSearchChange={setQuery}
        headingAccessory={
          <>
            <CounterLabel aria-hidden="true">{templates.length}</CounterLabel>
            <VisuallyHidden aria-live="polite">
              {templates.length} {templates.length === 1 ? data.countUnitOne : data.countUnitOther}
            </VisuallyHidden>
          </>
        }
      />

      {data.noAdditionalTemplatesLabel && !search ? (
        <p className="template-catalog__empty">{data.noAdditionalTemplatesLabel}</p>
      ) : null}

      {templates.length ? (
        <div className="template-catalog__grid">
          {templates.map((template) => (
            <TemplateCard
              key={template.id}
              template={template}
              openLabel={data.openTemplateLabel}
              unavailableLabel={data.previewUnavailableLabel}
            />
          ))}
        </div>
      ) : (
        <Blankslate spacious role="status" aria-live="polite">
          <Blankslate.Visual aria-hidden="true">
            <SearchIcon size={24} />
          </Blankslate.Visual>
          <Blankslate.Heading as="h2">{data.noSearchResultsHeading}</Blankslate.Heading>
          <Blankslate.Description>{data.noSearchResultsDescription}</Blankslate.Description>
          <Blankslate.PrimaryAction onClick={() => setQuery("")}>
            {data.clearSearchLabel}
          </Blankslate.PrimaryAction>
        </Blankslate>
      )}
    </section>
  )
}
