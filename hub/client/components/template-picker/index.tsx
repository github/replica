import { BrowserIcon, TriangleDownIcon } from "@primer/octicons-react"
import { ActionList, AnchoredOverlay, Button } from "@primer/react"
import { useEffect, useId, useRef, useState } from "react"

import { useDarkPrimerTheme } from "@hooks/use-dark-primer-theme"
import { screenshotViewportStyles } from "@utils/screenshot-viewports"

import type { StartingTemplate } from "./types"
import "./styles.css"

export function TemplatePicker({
  templates,
  selectedId,
  onChange,
  label,
  unavailableLabel,
}: {
  templates: StartingTemplate[]
  selectedId: string
  onChange: (id: string) => void
  label: string
  unavailableLabel: string
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const selectedOption = useRef<HTMLLIElement>(null)
  const labelId = useId()
  const [open, setOpen] = useState(false)
  const [failedScreenshots, setFailedScreenshots] = useState<string[]>([])
  const selected = templates.find((template) => template.id === selectedId)
  const dark = useDarkPrimerTheme()

  useEffect(() => {
    if (!open) return
    // Primer hides the nonmodal overlay until its position is ready.
    const frame = window.requestAnimationFrame(() => {
      if (!popup.current?.contains(document.activeElement)) selectedOption.current?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  return (
    <div
      className="template-picker"
      onBlur={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget) &&
          !popup.current?.contains(event.relatedTarget)
        )
          setOpen(false)
      }}
    >
      <AnchoredOverlay
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => {
          setOpen(false)
          trigger.current?.focus()
        }}
        anchorRef={trigger}
        focusTrapSettings={{ disabled: true }}
        focusZoneSettings={{ focusOutBehavior: "wrap" }}
        overlayProps={{
          ref: popup,
          initialFocusRef: selectedOption,
          preventFocusOnClose: true,
        }}
        width="large"
        renderAnchor={(props) => (
          <Button
            {...props}
            ref={trigger}
            leadingVisual={BrowserIcon}
            trailingAction={TriangleDownIcon}
            aria-label={`${label}: ${selected?.name ?? ""}`}
            aria-haspopup="listbox"
            onKeyDown={(event) => {
              if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault()
                popup.current?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus()
              } else props.onKeyDown?.(event)
            }}
          >
            {label}: {selected?.name}
          </Button>
        )}
      >
        <ActionList
          disableFocusZone
          role="listbox"
          aria-label={label}
          selectionVariant="single"
          onKeyDown={(event) => {
            if (
              event.key.length !== 1 ||
              event.key === " " ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey
            )
              return

            const options = Array.from(
              popup.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [],
            )
            const active = options.findIndex((option) => option === document.activeElement)
            const next = templates.findIndex((_, offset) =>
              templates[(active + offset + 1) % templates.length]?.name
                .toLowerCase()
                .startsWith(event.key.toLowerCase()),
            )
            if (next !== -1) {
              event.preventDefault()
              options[(active + next + 1) % options.length]?.focus()
            }
          }}
        >
          {templates.map((template, index) => {
            const screenshotSrc =
              dark && template.darkScreenshotSrc
                ? template.darkScreenshotSrc
                : template.screenshotSrc
            return (
              <ActionList.Item
                key={template.id}
                ref={template.id === selectedId ? selectedOption : undefined}
                role="option"
                aria-labelledby={`${labelId}-${index}`}
                selected={template.id === selectedId}
                onSelect={() => {
                  onChange(template.id)
                  setOpen(false)
                  trigger.current?.focus()
                }}
              >
                <span className="template-picker__content">
                  <span
                    className="template-picker__preview"
                    style={screenshotViewportStyles.desktop}
                  >
                    {screenshotSrc && !failedScreenshots.includes(screenshotSrc) ? (
                      <img
                        src={screenshotSrc}
                        alt=""
                        onError={() =>
                          setFailedScreenshots((previous) => [...previous, screenshotSrc])
                        }
                      />
                    ) : (
                      <span role="img" aria-label={unavailableLabel}>
                        <BrowserIcon size={24} aria-hidden="true" />
                      </span>
                    )}
                  </span>
                  <span className="template-picker__text" id={`${labelId}-${index}`}>
                    <span>{template.name}</span>{" "}
                    <ActionList.Description>{template.route}</ActionList.Description>
                  </span>
                </span>
              </ActionList.Item>
            )
          })}
        </ActionList>
      </AnchoredOverlay>
    </div>
  )
}
