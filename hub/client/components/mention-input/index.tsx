import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import type { ComponentProps } from "react"
import { ActionList, Button, Overlay, Textarea, useMergedRefs } from "@primer/react"

import { useMentionSource } from "@hooks/use-mention-source"
import { useNativeRequired } from "@hooks/use-native-required"
import { useReviewError } from "@hooks/use-review-error"
import type { MentionCandidate } from "@hooks/use-mention-source/context"
import type { MentionSource } from "@hooks/use-mention-source/context"
import { getMentionLogins } from "@utils/get-mention-logins"

import "./styles.css"

type Props = Omit<ComponentProps<"textarea">, "value" | "onChange"> & {
  value: string
  onValueChange: (value: string) => void
  resize?: ComponentProps<typeof Textarea>["resize"]
  autoSize?: ComponentProps<typeof Textarea>["autoSize"]
}

export function MentionInput({ value, onValueChange, onKeyDown, ref, ...props }: Props) {
  const source = useMentionSource()
  const input = useRef<HTMLTextAreaElement | null>(null)
  const inputRef = useNativeRequired(props.required, useMergedRefs(input, ref))
  const popup = useRef<HTMLDivElement | null>(null)
  const retryButton = useRef<HTMLButtonElement | null>(null)
  const listId = useId()
  const [caret, setCaret] = useState(value.length)
  const [dismissed, setDismissed] = useState(false)
  const [result, setResult] = useState<{
    source: MentionSource
    query: string
    retry: number
    candidates: MentionCandidate[]
    failed: boolean
  } | null>(null)
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState(0)
  const [position, setPosition] = useState({ left: 0, top: 0, width: 0 })
  const match = value.slice(0, caret).match(/(?:^|[\s(])@([a-zA-Z0-9_-]{0,39})$/)
  const query = match?.[1]?.toLowerCase()
  const open = source !== null && query !== undefined && !dismissed && !props.disabled
  const lookup = open && source.searchesByQuery === false ? "" : query
  const tooMany = getMentionLogins(value).length > 10
  const current =
    result?.source === source && result.query === lookup && result.retry === retry ? result : null
  const failed = current?.failed
  const waiting = current === null
  const suggestions =
    current?.candidates
      .filter((candidate) => candidate.login.toLowerCase().includes(query ?? ""))
      .slice(0, 8) ?? []
  const activeIndex = Math.min(selected, Math.max(0, suggestions.length - 1))
  const showLimitError = useReviewError(tooMany && source?.copy.limit)
  const showLoadError = useReviewError(open && failed && !waiting && source?.copy.error)

  useEffect(() => {
    input.current?.setCustomValidity(tooMany ? (source?.copy.limit ?? "") : "")
  }, [source?.copy.limit, tooMany])

  useEffect(() => {
    if (!open || !source || lookup === undefined) return

    const request = new AbortController()
    const timer = window.setTimeout(() => {
      setResult(null)
      void source.load(lookup, request.signal).then(
        (candidates) => {
          if (!request.signal.aborted)
            setResult({ source, query: lookup, retry, candidates, failed: false })
        },
        () => {
          if (!request.signal.aborted)
            setResult({ source, query: lookup, retry, candidates: [], failed: true })
        },
      )
    }, 150)
    return () => {
      request.abort()
      window.clearTimeout(timer)
    }
  }, [open, lookup, retry, source])

  useLayoutEffect(() => {
    if (!open) return

    function reposition() {
      const bounds = input.current?.getBoundingClientRect()
      if (!bounds) return

      setPosition({
        left: bounds.left,
        width: bounds.width,
        top: Math.max(
          4,
          window.innerHeight - bounds.bottom < 224 ? bounds.top - 224 : bounds.bottom,
        ),
      })
    }
    reposition()
    window.addEventListener("resize", reposition)
    window.addEventListener("scroll", reposition, true)
    return () => {
      window.removeEventListener("resize", reposition)
      window.removeEventListener("scroll", reposition, true)
    }
  }, [open])

  function choose(candidate: MentionCandidate) {
    if (query === undefined) return

    const start = caret - query.length - 1
    const token = `@${candidate.login} `
    onValueChange(value.slice(0, start) + token + value.slice(caret))
    setDismissed(true)
    const position = start + token.length
    window.requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(position, position)
      setCaret(position)
    })
  }

  return (
    <div className="mention-input">
      <Textarea
        block
        {...props}
        ref={inputRef}
        value={value}
        aria-autocomplete={source ? "list" : undefined}
        aria-controls={open && !waiting && !failed ? listId : undefined}
        aria-activedescendant={open && suggestions.length ? `${listId}-${activeIndex}` : undefined}
        onChange={(event) => {
          setCaret(event.currentTarget.selectionStart)
          setDismissed(false)
          setSelected(0)
          onValueChange(event.currentTarget.value)
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onInvalid={(event) => {
          if (tooMany && !showLimitError) event.preventDefault()
          props.onInvalid?.(event)
        }}
        onBlur={(event) => {
          if (!popup.current?.contains(event.relatedTarget)) setDismissed(true)
        }}
        onKeyDown={(event) => {
          if (open && event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            setDismissed(true)
            return
          }
          if (open && failed && !waiting && event.key === "Tab" && !event.shiftKey) {
            event.preventDefault()
            retryButton.current?.focus()
            return
          }
          const unmodified =
            !event.nativeEvent.isComposing &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey
          if (open && waiting && event.key === "Enter" && unmodified) {
            event.preventDefault()
            return
          }
          if (open && !waiting && !failed && suggestions.length) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault()
              setSelected(
                (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) %
                  suggestions.length,
              )
              return
            }
            if ((event.key === "Enter" || event.key === "Tab") && unmodified) {
              event.preventDefault()
              const candidate = suggestions[activeIndex]
              if (candidate) choose(candidate)
              return
            }
          }
          onKeyDown?.(event)
        }}
      />
      {showLimitError ? <span role="alert">{source?.copy.limit}</span> : null}
      {open && source ? (
        <Overlay
          ref={popup}
          className="mention-input__suggestions"
          style={position}
          position="fixed"
          role="presentation"
          returnFocusRef={input}
          ignoreClickRefs={[input]}
          preventFocusOnOpen
          preventFocusOnClose
          onClickOutside={() => setDismissed(true)}
          onEscape={(event) => {
            event.stopPropagation()
            setDismissed(true)
          }}
          onBlur={(event) => {
            if (
              event.relatedTarget !== input.current &&
              !event.currentTarget.contains(event.relatedTarget)
            )
              setDismissed(true)
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              setDismissed(true)
              input.current?.focus()
            } else if (event.key === "Tab" && event.shiftKey) {
              event.preventDefault()
              input.current?.focus()
            }
          }}
        >
          {waiting ? (
            <span role="status">{source.copy.loading}</span>
          ) : failed ? (
            <div role={showLoadError ? "alert" : undefined}>
              {showLoadError ? `${source.copy.error} ` : null}
              <Button
                ref={retryButton}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setRetry(retry + 1)
                  input.current?.focus()
                }}
              >
                {source.copy.retry}
              </Button>
            </div>
          ) : (
            <ActionList id={listId} role="listbox" aria-label={source.copy.suggestions}>
              {suggestions.map((candidate, index) => (
                <ActionList.Item
                  key={candidate.githubId ?? candidate.login}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  selected={index === activeIndex}
                  tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => choose(candidate)}
                >
                  @{candidate.login}
                </ActionList.Item>
              ))}
              {!suggestions.length ? <li role="presentation">{source.copy.empty}</li> : null}
            </ActionList>
          )}
        </Overlay>
      ) : null}
    </div>
  )
}
