import { useEffect, useRef } from "react"
import type { ReactNode } from "react"

import { SearchIcon, XIcon } from "@primer/octicons-react"
import { Heading, TextInput } from "@primer/react"
import { KeybindingHint } from "@primer/react/experimental"

import "./styles.css"

/** Heads the prototype collection and filters its contents. */
export function PrototypeIndexHeader({
  action,
  clearSearchLabel,
  heading,
  headingAccessory,
  headingAs = "h1",
  onSearchChange,
  onSearchSubmit,
  searchLabel,
  searchQuery,
  searchMaxLength,
  searchShortcutEnabled = true,
  tools,
  trailingTools,
}: {
  action?: ReactNode
  clearSearchLabel: string
  heading: string
  headingAccessory?: ReactNode
  headingAs?: "h1" | "h2"
  onSearchChange: (query: string) => void
  onSearchSubmit?: () => void
  searchLabel: string
  searchQuery: string
  searchMaxLength?: number
  searchShortcutEnabled?: boolean
  tools?: ReactNode
  trailingTools?: ReactNode
}) {
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!searchShortcutEnabled) return

    function focusSearch(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        searchInputRef.current?.focus()
      }
    }

    window.addEventListener("keydown", focusSearch)
    return () => window.removeEventListener("keydown", focusSearch)
  }, [searchShortcutEnabled])

  return (
    <header className="repository-page-header prototype-index-header">
      <div className="prototype-index-header__title-bar">
        <Heading as={headingAs} variant="medium" className="prototype-index-header__heading">
          {heading}
        </Heading>

        {headingAccessory}

        {action ? <div className="prototype-index-header__action">{action}</div> : null}
      </div>

      <div className="prototype-index-header__tools">
        {tools}

        <TextInput
          ref={searchInputRef}
          className="prototype-index-header__search"
          type="search"
          aria-label={searchLabel}
          aria-keyshortcuts="Meta+K Control+K"
          autoComplete="off"
          placeholder={searchLabel}
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          maxLength={searchMaxLength}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault()
              onSearchSubmit?.()
            }
          }}
          leadingVisual={SearchIcon}
          trailingVisual={
            searchQuery ? undefined : (
              <KeybindingHint
                keys="Mod+K"
                format="condensed"
                className="prototype-index-header__search-hint"
              />
            )
          }
          trailingAction={
            searchQuery ? (
              <TextInput.Action
                icon={XIcon}
                aria-label={clearSearchLabel}
                onClick={() => {
                  onSearchChange("")
                  searchInputRef.current?.focus()
                }}
              />
            ) : undefined
          }
        />

        {trailingTools ? (
          <div className="prototype-index-header__trailing-tools">{trailingTools}</div>
        ) : null}
      </div>
    </header>
  )
}
