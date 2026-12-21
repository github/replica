import { useEffect, useState } from "react"

import { TriangleDownIcon } from "@primer/octicons-react"
import { Button, Link, SelectPanel } from "@primer/react"
import type { SelectPanelProps } from "@primer/react"

import type { PrototypeAuthorResults, PrototypeListing } from "@utils/prototype-listing/types"

import "./styles.css"

type AuthorItem = SelectPanelProps["items"][number]

const allAuthorsId = "all"

/** Offers a searchable, single-selection panel of saved registration authors. */
export function PrototypeAuthorFilter({
  listing,
  onChange,
  onSearch,
}: {
  listing: PrototypeListing
  onChange: (author: string) => void
  onSearch: (
    query: string,
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<PrototypeAuthorResults>
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [cursor, setCursor] = useState<string | null>(null)
  const [results, setResults] = useState<PrototypeAuthorResults | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const { copy, viewer } = listing
  const label = `${copy.author}: ${listing.authorLabel}`
  const search = query.trim().toLowerCase()
  const meMatches = [copy.me, viewer.loginLabel, viewer.name].some((value) =>
    value?.toLowerCase().includes(search),
  )

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      onSearch(query, cursor, controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) setResults(value)
        },
        () => {
          if (!controller.signal.aborted) setFailed(true)
        },
      )
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, query, cursor, retry, onSearch])

  const items: AuthorItem[] = [
    { id: "me", text: copy.me, description: viewer.loginLabel, descriptionVariant: "inline" },
    { id: allAuthorsId, text: copy.allAuthors },
    ...(results?.authors ?? []).map((author) => ({
      id: author.id,
      text: `@${author.login}`,
      description: author.name ?? undefined,
      descriptionVariant: "inline" as const,
    })),
  ]
  const selectedId = listing.author || allAuthorsId
  const notice = failed
    ? {
        variant: "error" as const,
        text: (
          <>
            {copy.authorsFailed}{" "}
            <Link
              as="button"
              type="button"
              onClick={() => {
                setFailed(false)
                setResults(null)
                setRetry((value) => value + 1)
              }}
            >
              {copy.retry}
            </Link>
          </>
        ),
      }
    : results && !results.authors.length && search && !meMatches
      ? { variant: "info" as const, text: copy.noAuthors }
      : undefined
  const paging = results?.nextCursor ? (
    <SelectPanel.SecondaryActionButton
      onClick={() => {
        setCursor(results.nextCursor)
        setResults(null)
      }}
    >
      {copy.moreAuthors}
    </SelectPanel.SecondaryActionButton>
  ) : cursor ? (
    <SelectPanel.SecondaryActionButton
      onClick={() => {
        setCursor(null)
        setResults(null)
        setFailed(false)
      }}
    >
      {copy.firstAuthors}
    </SelectPanel.SecondaryActionButton>
  ) : undefined

  return (
    <div className="prototype-author-filter">
      <SelectPanel
        title={copy.author}
        open={open}
        onOpenChange={(value) => {
          setOpen(value)
          if (!value) {
            setQuery("")
            setCursor(null)
            setResults(null)
            setFailed(false)
          }
        }}
        renderAnchor={(anchorProps) => (
          <Button
            {...anchorProps}
            className="prototype-author-filter__trigger"
            aria-label={label}
            block
            alignContent="start"
            trailingAction={TriangleDownIcon}
          >
            <span className="prototype-author-filter__label" title={label}>
              {label}
            </span>
          </Button>
        )}
        placeholder={copy.searchAuthors}
        placeholderText={copy.searchAuthors}
        inputLabel={copy.searchAuthors}
        filterValue={query}
        textInputProps={{ maxLength: 200 }}
        onFilterChange={(value) => {
          setQuery(value)
          setCursor(null)
          setResults(null)
          setFailed(false)
        }}
        items={items}
        loading={!results && !failed}
        selected={items.find((item) => item.id === selectedId)}
        onSelectedChange={(item: AuthorItem | undefined) => {
          if (!item) return
          onChange(item.id === allAuthorsId ? "" : String(item.id))
        }}
        showSelectedOptionsFirst={false}
        notice={notice}
        secondaryAction={paging}
        width="medium"
      />
    </div>
  )
}
