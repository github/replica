import { useEffect, useId, useRef, useState } from "react"

import { Button, Checkbox, FormControl, Text, TextInput } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { useScrollFade } from "@hooks/use-scroll-fade"

import type {
  AddHubAdministratorsData,
  HubAdministratorCandidate,
  HubAdministratorSearchResults,
} from "./types"
import "./styles.css"

export function AddHubAdministrators({
  data,
  errorMessage,
  onSearch,
  onClose,
  pending,
}: {
  data: AddHubAdministratorsData
  errorMessage?: string | null
  onSearch: (query: string) => Promise<HubAdministratorSearchResults>
  onClose: () => void
  pending?: boolean
}) {
  const body = useScrollFade<HTMLDivElement>()
  const resultList = useScrollFade<HTMLDivElement>()
  const descriptionId = useId()
  const searchId = useId()
  const searchInput = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  const [retry, setRetry] = useState(0)
  const [results, setResults] = useState<HubAdministratorSearchResults | null>(null)
  const [error, setError] = useState(false)
  const [selected, setSelected] = useState<HubAdministratorCandidate[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const [localSubmitting, setSubmitting] = useState(false)
  const submitting = pending ?? localSubmitting
  const visibleUsers = [
    ...selected.filter((user) => !results?.users.some((entry) => entry.id === user.id)),
    ...(results?.users ?? []),
  ]

  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      if (data.operation && !query.trim()) {
        setResults({ users: [], more: false })
        return
      }
      onSearch(query).then(
        (value) => {
          if (active) setResults(value)
        },
        () => {
          if (active) setError(true)
        },
      )
    }, 200)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [data.operation, onSearch, query, retry])

  function toggle(user: HubAdministratorCandidate) {
    setSelected((current) =>
      current.some((entry) => entry.id === user.id)
        ? current.filter((entry) => entry.id !== user.id)
        : [...current, user],
    )
    setConfirmed(false)
  }

  return (
    <CanvasDialog
      title={data.heading}
      closeLabel={data.cancelLabel}
      closeDisabled={submitting}
      closeOnBackdropClick={false}
      onClose={onClose}
      descriptionId={descriptionId}
      width="36rem"
      className="add-hub-administrators"
      initialFocusRef={searchInput}
    >
      <div ref={body} className="add-hub-administrators__body">
        <div className="add-hub-administrators__content">
          <Text as="p" id={descriptionId}>
            {data.description}
          </Text>

          <FormControl id={searchId}>
            <FormControl.Label>{data.searchLabel}</FormControl.Label>
            <TextInput
              ref={searchInput}
              type="search"
              placeholder={data.searchPlaceholder}
              value={query}
              maxLength={100}
              disabled={submitting}
              onChange={(event) => {
                setQuery(event.target.value)
                setResults(null)
                setError(false)
              }}
            />
          </FormControl>

          <div
            ref={resultList}
            className="add-hub-administrators__results"
            aria-busy={!results && !error}
          >
            <div>
              {error ? (
                <div className="add-hub-administrators__search-error">
                  <HubAlert variant="warning" title={data.searchFailedLabel} />
                  <Button
                    type="button"
                    variant="default"
                    onClick={() => {
                      setError(false)
                      setResults(null)
                      setRetry((value) => value + 1)
                    }}
                  >
                    {data.retryLabel}
                  </Button>
                </div>
              ) : !results ? (
                <Text as="p" role="status">
                  {data.loadingLabel}
                </Text>
              ) : !results.users.length ? (
                <Text as="p" role="status">
                  {data.emptyLabel}
                </Text>
              ) : null}
              {visibleUsers.length ? (
                <ul className="add-hub-administrators__users">
                  {visibleUsers.map((user) => {
                    const checked = selected.some((entry) => entry.id === user.id)
                    const displayName = user.name ?? user.login ?? "Profile unavailable"
                    const provider = user.provider ?? "provider unavailable"
                    return (
                      <li key={user.id}>
                        <label className="add-hub-administrators__user">
                          <Checkbox
                            aria-label={`${displayName}, ${provider}, membership ${user.id}`}
                            checked={checked}
                            disabled={submitting || (!checked && selected.length >= 50)}
                            onChange={() => toggle(user)}
                          />
                          <span className="add-hub-administrators__identity">
                            <strong>{displayName}</strong>
                            <Text as="span" size="small">
                              {user.login ? `@${user.login}` : "Login unavailable"}
                            </Text>
                            <Text as="span" size="small">
                              {provider} · Membership {user.id}
                            </Text>
                          </span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              ) : null}
              {results?.more ? <Text as="p">{data.moreLabel}</Text> : null}
            </div>
          </div>

          <form
            action={data.submitPath}
            method="post"
            onSubmit={(event) => {
              if (!selected.length || !confirmed || submitting) {
                event.preventDefault()
                return
              }
              if (pending === undefined) setSubmitting(true)
            }}
          >
            {errorMessage ? <HubAlert variant="critical" title={errorMessage} /> : null}
            {data.operation ? (
              <input type="hidden" name="operation" value={data.operation} />
            ) : (
              <>
                <input type="hidden" name="confirmed" value={confirmed ? "1" : "0"} />
              </>
            )}
            {selected.map((user) => (
              <input
                key={user.id}
                type="hidden"
                name={data.operation ? "targetMembershipIds" : "user_ids[]"}
                value={user.id}
              />
            ))}
            {selected.length ? (
              <label className="add-hub-administrators__confirmation">
                <Checkbox
                  checked={confirmed}
                  required
                  disabled={submitting}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                <span>{data.confirmLabel}</span>
              </label>
            ) : null}
            <div className="add-hub-administrators__actions">
              <Button
                type="button"
                variant="default"
                disabled={submitting}
                onClick={onClose}
              >
                {data.cancelLabel}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={!selected.length || !confirmed || submitting}
              >
                {data.submitLabel}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </CanvasDialog>
  )
}
