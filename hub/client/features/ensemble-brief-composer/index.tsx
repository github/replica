import {
  ChevronDownIcon,
  ArrowUpIcon,
  CommentDiscussionIcon,
  DeviceDesktopIcon,
  DeviceMobileIcon,
  PeopleIcon,
  PlusIcon,
  XIcon,
} from "@primer/octicons-react"
import {
  Button,
  FormControl,
  IconButton,
  Label,
  SegmentedControl,
  Text,
  TextInput,
} from "@primer/react"
import { Popover } from "radix-ui"
import { useEffect, useId, useRef, useState } from "react"
import type { KeyboardEvent } from "react"

import { EnsembleSeatAvatar } from "@components/ensemble-seat-avatar"
import { ensembleSeatMarks } from "@components/ensemble-seat-avatar/constants"
import type { EnsembleSeatContract } from "@utils/ensemble-session/types"

import { ensembleBriefFormats, readSpeechRecognition } from "./constants"
import type { EnsembleBriefFormatId, EnsembleBriefSuggestion, SpeechRecognitionLike } from "./types"

import { MicrophoneIcon } from "./microphone-icon"
import "./styles.css"

export interface EnsembleBriefComposerProps {
  seats: EnsembleSeatContract[]
  pending: boolean
  /** Short chip labels that fill in a full example brief. */
  suggestions: EnsembleBriefSuggestion[]
  /** Shown under the composer, e.g. that scripted seats always build the demo. */
  hint?: string | null
  onSubmit: (input: { title: string; brief: string }) => void
}

/** Derives a session title from the brief's first sentence when none is given. */
function titleFromBrief(brief: string) {
  const firstSentence = brief.trim().split(/(?<=[.!?])\s|\n/)[0] ?? ""
  return firstSentence.length > 80 ? `${firstSentence.slice(0, 79).trimEnd()}…` : firstSentence
}

/** Brief composer for starting an Ensemble session: format, brief, optional title, and seats. */
export function EnsembleBriefComposer({
  seats,
  pending,
  suggestions,
  hint,
  onSubmit,
}: EnsembleBriefComposerProps) {
  const [brief, setBrief] = useState("")
  const [title, setTitle] = useState("")
  const [format, setFormat] = useState<EnsembleBriefFormatId>("desktop")
  const [detailsOpen, setDetailsOpen] = useState(false)
  // Radix portals the popover here, inside PrimerScope, so Primer's color tokens still apply.
  const [popoverContainer, setPopoverContainer] = useState<HTMLDivElement | null>(null)
  const [listening, setListening] = useState(false)
  const recognition = useRef<SpeechRecognitionLike | null>(null)
  // Hub renders this page only in the browser, so the check can run during the first render.
  const [speechSupported] = useState(() => readSpeechRecognition() !== null)
  const briefId = useId()
  const formatHintId = useId()

  useEffect(() => () => recognition.current?.abort(), [])

  const selectedFormat = ensembleBriefFormats.find(({ id }) => id === format)!
  const canSubmit = brief.trim().length > 0 && !pending

  function submit() {
    if (!canSubmit) return
    const text = brief.trim()
    onSubmit({
      title: title.trim() || titleFromBrief(text),
      brief: `${text}\n\nFormat: ${selectedFormat.label}. ${selectedFormat.description}`,
    })
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      submit()
    }
  }

  function toggleListening() {
    if (listening) {
      recognition.current?.stop()
      return
    }
    const Recognition = readSpeechRecognition()
    if (!Recognition) return
    const session = new Recognition()
    session.lang = document.documentElement.lang || "en-US"
    session.interimResults = false
    session.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim()
      if (transcript) setBrief((current) => (current ? `${current} ${transcript}` : transcript))
    }
    session.onend = () => setListening(false)
    session.onerror = () => setListening(false)
    recognition.current = session
    setListening(true)
    session.start()
  }

  return (
    <div className="ensemble-brief-composer" ref={setPopoverContainer}>
      <div className="ensemble-brief-composer__format">
        <SegmentedControl
          aria-label="Prototype format"
          aria-describedby={formatHintId}
          onChange={(index) => setFormat(ensembleBriefFormats[index]!.id)}
        >
          {ensembleBriefFormats.map((option) => (
            <SegmentedControl.Button
              key={option.id}
              selected={option.id === format}
              leadingVisual={
                option.id === "phone"
                  ? DeviceMobileIcon
                  : option.id === "desktop"
                    ? DeviceDesktopIcon
                    : CommentDiscussionIcon
              }
            >
              {option.label}
            </SegmentedControl.Button>
          ))}
        </SegmentedControl>
        <Text as="p" id={formatHintId} className="ensemble-brief-composer__format-hint">
          {selectedFormat.description}
        </Text>
      </div>

      <form
        className="ensemble-brief-composer__card"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <label htmlFor={briefId} className="ensemble-brief-composer__sr-only">
          Brief
        </label>
        <textarea
          id={briefId}
          className="ensemble-brief-composer__input"
          placeholder="Describe the prototype you want…"
          rows={3}
          maxLength={3800}
          value={brief}
          onChange={(event) => setBrief(event.target.value)}
          onKeyDown={onKeyDown}
        />

        {detailsOpen ? (
          <div className="ensemble-brief-composer__details">
            <FormControl>
              <FormControl.Label>Session title</FormControl.Label>
              <FormControl.Caption>
                Optional. Defaults to the first sentence of the brief.
              </FormControl.Caption>
              <TextInput
                block
                maxLength={200}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </FormControl>
          </div>
        ) : null}

        <div className="ensemble-brief-composer__toolbar">
          <div className="ensemble-brief-composer__tools">
            <Button
              variant="invisible"
              leadingVisual={detailsOpen ? XIcon : PlusIcon}
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((open) => !open)}
            >
              Details
            </Button>
            <Popover.Root>
              <Popover.Trigger asChild>
                <Button
                  variant="invisible"
                  leadingVisual={PeopleIcon}
                  trailingVisual={ChevronDownIcon}
                >
                  {seats.length} seats
                </Button>
              </Popover.Trigger>
              <Popover.Portal container={popoverContainer}>
                <Popover.Content
                  className="ensemble-brief-composer__popover"
                  side="bottom"
                  align="start"
                  sideOffset={8}
                  collisionPadding={16}
                  aria-label="Seats in this session"
                >
                  <div className="ensemble-brief-composer__popover-header">
                    <Text as="p" className="ensemble-brief-composer__popover-title">
                      Seats in this session
                    </Text>
                    <Popover.Close asChild>
                      <IconButton
                        variant="invisible"
                        size="small"
                        icon={XIcon}
                        aria-label="Close"
                      />
                    </Popover.Close>
                  </div>
                  <ul className="ensemble-brief-composer__seat-list">
                    {seats.map((seat) => (
                      <li key={seat.id} className="ensemble-brief-composer__seat">
                        <EnsembleSeatAvatar seat={seat.id} size={24} />
                        <div className="ensemble-brief-composer__seat-copy">
                          <Text as="p" className="ensemble-brief-composer__seat-name">
                            {seat.name}{" "}
                            <span className="ensemble-brief-composer__seat-discipline">
                              {ensembleSeatMarks[seat.id].discipline}
                            </span>
                          </Text>
                          <Text as="p" className="ensemble-brief-composer__seat-responsibility">
                            {seat.responsibility}
                          </Text>
                          <div className="ensemble-brief-composer__seat-scope">
                            {seat.mutationScope.length ? (
                              seat.mutationScope.map((kind) => (
                                <Label key={kind} size="small">
                                  {kind}
                                </Label>
                              ))
                            ) : (
                              <Label size="small" variant="secondary">
                                Directs and reviews
                              </Label>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <Popover.Arrow className="ensemble-brief-composer__popover-arrow" />
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
          <div className="ensemble-brief-composer__tools">
            {speechSupported ? (
              <IconButton
                variant="invisible"
                icon={MicrophoneIcon}
                aria-label={listening ? "Stop dictation" : "Dictate the brief"}
                aria-pressed={listening}
                className={listening ? "ensemble-brief-composer__mic--on" : undefined}
                onClick={toggleListening}
              />
            ) : null}
            <Button
              type="submit"
              variant="primary"
              disabled={!canSubmit}
              trailingVisual={ArrowUpIcon}
            >
              {pending ? "Starting…" : "Start the session"}
            </Button>
          </div>
        </div>
      </form>

      <Text as="p" className="ensemble-brief-composer__meta">
        <kbd>⌘</kbd> <kbd>Enter</kbd> to send{hint ? ` · ${hint}` : null}
      </Text>

      {suggestions.length ? (
        <ul className="ensemble-brief-composer__suggestions" aria-label="Example briefs">
          {suggestions.map((suggestion) => (
            <li key={suggestion.label}>
              <button
                type="button"
                className="ensemble-brief-composer__suggestion"
                onClick={() => setBrief(suggestion.brief)}
              >
                {suggestion.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {speechSupported ? (
        <Text as="p" className="ensemble-brief-composer__notice">
          Dictation uses your browser&apos;s speech recognition. Some browsers send the audio to
          their own speech service to turn it into text.
        </Text>
      ) : null}
    </div>
  )
}
