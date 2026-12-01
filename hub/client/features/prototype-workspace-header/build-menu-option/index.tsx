import { XCircleIcon } from "@primer/octicons-react"
import { ActionMenu } from "@primer/react-brand"
import type { ComponentProps, KeyboardEvent } from "react"

import { HubSpinner } from "@components/hub-spinner"

import type { PrototypeWorkspaceHeaderData } from "../types"

export function BuildMenuOption({
  build,
  path,
  selected,
  onKeyDown,
  handler,
  type,
}: Pick<ComponentProps<typeof ActionMenu.Item>, "handler" | "type"> & {
  build: PrototypeWorkspaceHeaderData["buildOptions"][number]
  path: string | null
  selected: boolean
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}) {
  const accessibleName = build.stateLabel ? `${build.label} ${build.stateLabel}` : undefined
  const content = (
    <span className="review-shell__build-option-content">
      <span className="review-shell__build-option-label">{build.label}</span>
      {build.stateLabel && ["queued", "running", "failed"].includes(build.state) ? (
        <span className="review-shell__build-status" title={build.stateLabel}>
          {build.state === "failed" ? (
            <XCircleIcon size={16} className="review-shell__build-status-failed" />
          ) : (
            <HubSpinner decorative size="small" />
          )}
        </span>
      ) : null}
    </span>
  )

  // Failed and running Builds stay listed without navigation.
  if (!path)
    return (
      <ActionMenu.Item
        disabled
        value={String(build.number)}
        type={type}
        className="review-shell__build-option"
        aria-label={accessibleName}
      >
        {content}
      </ActionMenu.Item>
    )

  return (
    <ActionMenu.Item
      as="a"
      href={path}
      value={String(build.number)}
      type={type}
      className="review-shell__build-option"
      aria-label={accessibleName}
      aria-current={selected ? "page" : undefined}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        const link =
          event.target instanceof Element
            ? event.target.closest<HTMLAnchorElement>("a[href]")
            : null
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          !link ||
          !event.currentTarget.contains(link) ||
          (link.target && link.target !== "_self") ||
          link.hasAttribute("download")
        )
          return

        // Brand's anchor items do not invoke the overlay's close-and-focus handler.
        handler?.(String(build.number))
      }}
    >
      {content}
    </ActionMenu.Item>
  )
}
