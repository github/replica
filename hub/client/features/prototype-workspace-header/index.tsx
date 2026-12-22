import {
  AlertIcon,
  HistoryIcon,
  InfoIcon,
  KebabHorizontalIcon,
  LinkIcon,
  LightBulbIcon,
  MoonIcon,
  PencilIcon,
  RepoForkedIcon,
  SunIcon,
  TrashIcon,
  XIcon,
} from "@primer/octicons-react"
import { ActionList, ActionMenu, Avatar, IconButton } from "@primer/react"
import { useRef, useState } from "react"
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react"

import { BuildStateLabel } from "@components/build-state-label"
import { PrototypeReviewControls } from "@features/prototype-review-controls"
import { PrototypeWorkspaceHeaderLayout } from "@features/prototype-workspace-header-layout"
import { useHubTheme } from "@hooks/use-hub-theme"
import { useControlQuery } from "@hooks/use-prototype-control-query"
import { withControlQuery } from "@utils/prototype-controls-url/with-control-query"
import { getUserAvatarProps } from "@utils/user-avatar-props"

import { BuildMenuOption } from "./build-menu-option"
import type { PrototypeWorkspaceHeaderProps } from "./types"

export function PrototypeWorkspaceHeader({
  data,
  onShowInfo,
  editDetails,
  fork,
  reviewControls,
  onControlsToolbarMount,
  onShowAgentReportedUse,
  deletePrototype,
}: PrototypeWorkspaceHeaderProps) {
  const { resolvedColorMode, setColorMode } = useHubTheme()
  const controls = useControlQuery()
  function controlPath(path: string) {
    const url = new URL(withControlQuery(path, controls.query))
    return `${url.pathname}${url.search}${url.hash}`
  }
  const [buildMenu, setBuildMenu] = useState({
    align: "end" as "start" | "end",
    maxWidth: null as number | null,
    height: 460,
  })
  const [buildMenuOpen, setBuildMenuOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const preserveMenuOpen = useRef(false)
  const dark = resolvedColorMode === "dark"
  const themeLabel = dark ? data.useLightThemeLabel : data.useDarkThemeLabel
  const selectedBuildNumber = data.selectedBuildNumber ?? data.selectedBuild?.number
  const selectedVersion = selectedBuildNumber ?? data.latestBuild?.number
  const menuLinks = data.browseReplica
    ? []
    : [
        ...(data.shareLinksPath && data.shareLinksLabel
          ? [
              {
                label: data.shareLinksLabel,
                path: controlPath(data.shareLinksPath),
                icon: LinkIcon,
              },
            ]
          : []),
        ...(data.historyPath
          ? [{ label: data.historyLabel, path: controlPath(data.historyPath), icon: HistoryIcon }]
          : []),
      ]

  function activateMenuLink(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    const link =
      event.currentTarget instanceof HTMLAnchorElement
        ? event.currentTarget
        : event.currentTarget.querySelector<HTMLAnchorElement>("a")
    link?.click()
  }

  function handleMenuOpenChange(setOpen: (open: boolean) => void, open: boolean) {
    if (!open && preserveMenuOpen.current) {
      preserveMenuOpen.current = false
      return
    }

    setOpen(open)
  }

  function preserveMenuOnModifiedClick(event: MouseEvent<HTMLAnchorElement>) {
    const link = event.currentTarget
    if (
      !event.defaultPrevented &&
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      (!link.target || link.target === "_self") &&
      !link.hasAttribute("download")
    )
      return

    preserveMenuOpen.current = true
    queueMicrotask(() => {
      preserveMenuOpen.current = false
    })
  }

  const authorAvatar = data.browseReplica ? null : (
    <Avatar {...getUserAvatarProps(data.author.avatarUrl)} size={28} />
  )

  return (
    <PrototypeWorkspaceHeaderLayout
      author={
        data.browseReplica ? null : data.author.url ? (
          <a
            href={data.author.url}
            aria-label={data.author.label}
            title={data.author.label}
            className="review-shell__author"
          >
            {authorAvatar}
          </a>
        ) : (
          <span aria-label={data.author.label} title={data.author.label}>
            {authorAvatar}
          </span>
        )
      }
      title={
        <a href={data.branchPath} className="review-shell__branch-link">
          {data.prototypeName ?? data.branchName}
        </a>
      }
      identityTrailing={
        <>
          {!data.browseReplica && editDetails ? (
            <IconButton
              icon={PencilIcon}
              variant="invisible"
              size="small"
              aria-label={editDetails.label}
              description={editDetails.label}
              onClick={editDetails.onClick}
            />
          ) : !data.browseReplica && onShowInfo && data.prototypeInfoLabel ? (
            <IconButton
              icon={InfoIcon}
              variant="invisible"
              size="small"
              aria-label={data.prototypeInfoLabel}
              description={data.prototypeInfoLabel}
              onClick={onShowInfo}
            />
          ) : null}

          {!data.selectedBuild && data.latestBuild ? (
            <BuildStateLabel state={data.latestBuild.state} label={data.latestBuild.stateLabel} />
          ) : null}
        </>
      }
    >
      {fork ? (
        <IconButton
          icon={RepoForkedIcon}
          aria-label={fork.label}
          description={fork.label}
          onClick={fork.onClick}
        />
      ) : null}

      <IconButton
        icon={dark ? SunIcon : MoonIcon}
        aria-label={themeLabel}
        description={themeLabel}
        onClick={() => setColorMode(dark ? "light" : "dark")}
      />

      {data.selectedBuild && onControlsToolbarMount ? (
        <span className="review-shell__controls-toolbar" ref={onControlsToolbarMount} />
      ) : null}

      {!data.browseReplica && data.buildOptions.length > 0 ? (
        <div
          className="review-shell__build-menu"
          style={
            {
              "--review-shell-build-menu-max-width": buildMenu.maxWidth
                ? `${buildMenu.maxWidth}px`
                : undefined,
              "--review-shell-build-menu-height": `${buildMenu.height}px`,
            } as CSSProperties
          }
        >
          <ActionMenu
            open={buildMenuOpen}
            onOpenChange={(open) => handleMenuOpenChange(setBuildMenuOpen, open)}
          >
            <ActionMenu.Button
              className="review-shell__build-selector"
              variant="default"
              size="small"
              aria-label={[
                data.buildSelectionLabel,
                selectedVersion && `v${selectedVersion}`,
                data.newerBuildLabel,
              ]
                .filter(Boolean)
                .join(", ")}
              onClick={(event) => {
                const bounds = event.currentTarget.getBoundingClientRect()
                const scrollport = event.currentTarget
                  .closest(".repository-workspace__content")
                  ?.getBoundingClientRect()
                const left = Math.max(0, scrollport?.left ?? 0) + 8
                const right =
                  Math.min(window.innerWidth, scrollport?.right ?? window.innerWidth) - 8
                const spaceBefore = bounds.right - left
                const spaceAfter = right - bounds.left
                const align = spaceBefore >= spaceAfter ? "end" : "start"
                setBuildMenu({
                  align,
                  maxWidth: Math.max(0, align === "end" ? spaceBefore : spaceAfter),
                  height: Math.max(
                    0,
                    Math.min(window.innerHeight, scrollport?.bottom ?? window.innerHeight) -
                      bounds.bottom -
                      8,
                  ),
                })
              }}
            >
              {selectedVersion ? `v${selectedVersion}` : data.buildSelectionLabel}
              {data.newerBuildLabel ? (
                <span className="review-shell__build-warning" title={data.newerBuildLabel}>
                  <AlertIcon aria-hidden="true" size={16} />
                </span>
              ) : null}
            </ActionMenu.Button>
            <ActionMenu.Overlay aria-label={data.buildSelectionLabel} align={buildMenu.align}>
              <ActionList>
                {data.buildOptions.map((build) => {
                  const path = build.path ? controlPath(build.path) : null
                  return (
                    <BuildMenuOption
                      key={build.number}
                      build={build}
                      path={path}
                      selected={
                        build.number === selectedBuildNumber && build.state === "successful"
                      }
                      onKeyDown={activateMenuLink}
                      onClickCapture={preserveMenuOnModifiedClick}
                    />
                  )
                })}
              </ActionList>
            </ActionMenu.Overlay>
          </ActionMenu>
        </div>
      ) : null}

      {!data.browseReplica && reviewControls ? (
        <PrototypeReviewControls {...reviewControls} noBuild={!data.selectedBuild} />
      ) : null}

      {!data.browseReplica &&
      (menuLinks.length > 0 ||
        (data.agentReportedUseLabel && onShowAgentReportedUse) ||
        deletePrototype) ? (
        <div className="review-shell__more-menu">
          <ActionMenu
            open={moreMenuOpen}
            onOpenChange={(open) => handleMenuOpenChange(setMoreMenuOpen, open)}
          >
            <ActionMenu.Anchor>
              <IconButton
                className="review-shell__more-trigger"
                variant="default"
                size="medium"
                aria-label={data.moreActionsLabel}
                icon={KebabHorizontalIcon}
              />
            </ActionMenu.Anchor>
            <ActionMenu.Overlay aria-label={data.moreActionsLabel} align="end">
              <ActionList>
                {menuLinks.map(({ label, path, icon: Icon }) => (
                  <ActionList.LinkItem
                    key={path}
                    as="a"
                    href={path}
                    onClickCapture={preserveMenuOnModifiedClick}
                    onKeyDown={activateMenuLink}
                  >
                    <ActionList.LeadingVisual>
                      <Icon size={16} />
                    </ActionList.LeadingVisual>
                    {label}
                  </ActionList.LinkItem>
                ))}
                {data.agentReportedUseLabel && onShowAgentReportedUse ? (
                  <ActionList.Item
                    className="review-shell__more-action"
                    onSelect={onShowAgentReportedUse}
                  >
                    <ActionList.LeadingVisual>
                      <LightBulbIcon size={16} />
                    </ActionList.LeadingVisual>
                    {data.agentReportedUseLabel}
                  </ActionList.Item>
                ) : null}
                {deletePrototype ? (
                  <ActionList.Item variant="danger" onSelect={deletePrototype.onClick}>
                    <ActionList.LeadingVisual>
                      <TrashIcon size={16} />
                    </ActionList.LeadingVisual>
                    {deletePrototype.label}
                  </ActionList.Item>
                ) : null}
              </ActionList>
            </ActionMenu.Overlay>
          </ActionMenu>
        </div>
      ) : null}

      <div className="review-shell__actions-scroller">
        <IconButton
          as="a"
          href={data.closePath ? controlPath(data.closePath) : data.repositoryPath}
          icon={XIcon}
          size="small"
          className="review-shell__close-action"
          aria-label={
            data.closePath ? data.closeLabel : "Close and return to the prototype gallery"
          }
          description={data.closeLabel}
        />
      </div>
    </PrototypeWorkspaceHeaderLayout>
  )
}
