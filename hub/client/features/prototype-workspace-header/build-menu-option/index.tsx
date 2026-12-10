import { XCircleIcon } from "@primer/octicons-react"
import { ActionList, Spinner, VisuallyHidden } from "@primer/react"
import type { KeyboardEvent, MouseEvent } from "react"

import type { PrototypeWorkspaceHeaderData } from "../types"

export function BuildMenuOption({
  build,
  path,
  selected,
  onKeyDown,
  onClickCapture,
}: {
  build: PrototypeWorkspaceHeaderData["buildOptions"][number]
  path: string | null
  selected: boolean
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  onClickCapture: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const content = (
    <span className="review-shell__build-option-content">
      <span className="review-shell__build-option-label">{build.label}</span>
      {build.stateLabel ? <VisuallyHidden>, {build.stateLabel}</VisuallyHidden> : null}
      {build.stateLabel && ["queued", "running", "failed"].includes(build.state) ? (
        <span className="review-shell__build-status" title={build.stateLabel}>
          {build.state === "failed" ? (
            <XCircleIcon size={16} className="review-shell__build-status-failed" />
          ) : (
            <Spinner size="small" srText={null} />
          )}
        </span>
      ) : null}
    </span>
  )

  // Failed and running Builds stay listed without navigation.
  if (!path)
    return (
      <ActionList.Item
        disabled
        className="review-shell__build-option"
      >
        {content}
      </ActionList.Item>
    )

  return (
    <ActionList.LinkItem
      as="a"
      href={path}
      active={selected}
      className="review-shell__build-option"
      aria-current={selected ? "page" : undefined}
      onKeyDown={onKeyDown}
      onClickCapture={onClickCapture}
    >
      {content}
    </ActionList.LinkItem>
  )
}
