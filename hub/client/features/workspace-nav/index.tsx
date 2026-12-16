import { Fragment } from "react"
import type { MouseEventHandler, ReactNode } from "react"

import {
  BeakerIcon,
  GearIcon,
  GraphIcon,
  HomeIcon,
  LightBulbIcon,
  PlusIcon,
  RepoIcon,
} from "@primer/octicons-react"
import { Tooltip } from "@primer/react-brand"

import { RepositoryNavigationItem } from "@components/repository-navigation-item"
import { RepositorySelector } from "@components/repository-selector"
import type { RepositorySelectorStatus } from "@components/repository-selector/types"
import { WorkspaceNavigation } from "@components/workspace-navigation"

import type { WorkspaceNavData } from "./types"
import { WorkspaceInbox } from "./inbox"

const settingsSections = new Set<WorkspaceNavData["selectedSection"]>([
  "settings",
  "appearance",
  "canvas",
  "admins",
  "sharing",
  "publishing",
  "sessions",
  "copilot",
  "audit",
  "security",
])

/** Keeps repository and Hub navigation permissions independent. */
export function WorkspaceNav({
  collapsed,
  data,
  inboxPreview,
  onInboxClick,
  onCollapsedChange,
  repositoryChoices,
}: {
  collapsed: boolean
  data: WorkspaceNavData
  inboxPreview?: (close: () => void) => ReactNode
  onInboxClick?: MouseEventHandler<HTMLAnchorElement>
  onCollapsedChange: (collapsed: boolean) => void
  repositoryChoices?: RepositorySelectorStatus
}) {
  const repository = data.repository
  const repositoryLinks = repository
    ? [
        {
          label: repository.newPrototypeLabel,
          path: repository.newPrototypePath,
          section: "new",
          icon: PlusIcon,
        },
        {
          label: repository.prototypesLabel,
          path: repository.prototypesPath,
          section: "prototypes",
          icon: BeakerIcon,
        },
        {
          label: repository.analyticsLabel,
          path: repository.analyticsPath,
          section: "analytics",
          icon: GraphIcon,
        },
        {
          label: repository.learningsLabel,
          path: repository.learningsPath,
          section: "learnings",
          icon: LightBulbIcon,
        },
      ]
    : [
        {
          label: data.repositoriesLabel,
          path: data.repositoriesPath,
          section: data.emptyRepositoryLabel ? "prototypes" : "repositories",
          icon: data.emptyRepositoryLabel ? BeakerIcon : RepoIcon,
        },
      ]
  const primaryLinks = [
    { label: data.welcomeLabel, path: data.welcomePath, section: "welcome", icon: HomeIcon },
    ...repositoryLinks,
  ]
  const settingsItem =
    data.hubSettingsPath && data.hubSettingsLabel ? (
      <RepositoryNavigationItem
        href={data.hubSettingsPath}
        icon={GearIcon}
        label={data.hubSettingsLabel}
        selected={settingsSections.has(data.selectedSection)}
      />
    ) : null

  return (
    <WorkspaceNavigation
      data={data}
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
      navigationHeader={
        repository ? (
          <RepositorySelector
            ariaLabel={repository.repositorySelectorLabel}
            collapsed={collapsed}
            menuLabel={repository.repositoryMenuLabel}
            repositories={repository.repositories}
            selectedRepositoryId={repository.selectedRepositoryId}
            status={repositoryChoices}
          />
        ) : data.emptyRepositoryLabel ? (
          <RepositorySelector
            ariaLabel={data.emptyRepositoryLabel}
            emptyLabel={data.emptyRepositoryLabel}
            collapsed={collapsed}
            menuLabel="Repositories"
            repositories={[]}
            selectedRepositoryId={null}
          />
        ) : null
      }
      secondaryNavigation={
        settingsItem ? (
          <nav aria-label={data.settingsNavigationLabel ?? data.navigationLabel}>
            <ul className="repository-navigation__list">
              <li>
                {collapsed ? (
                  <Tooltip text={data.hubSettingsLabel ?? ""} type="label" direction="e">
                    {settingsItem}
                  </Tooltip>
                ) : (
                  settingsItem
                )}
              </li>
            </ul>
          </nav>
        ) : null
      }
    >
      <nav className="repository-navigation__links" aria-label={data.navigationLabel}>
        <ul className="repository-navigation__list">
          {primaryLinks.map((link) => {
            if (!link.path || !link.label) return null
            const selectedSection = data.selectedSection ?? "prototypes"
            const item = (
              <RepositoryNavigationItem
                href={link.path}
                icon={link.icon}
                label={link.label}
                selected={selectedSection === link.section}
              />
            )
            return (
              <Fragment key={link.section}>
                <li>
                  {collapsed ? (
                    <Tooltip text={link.label} type="label" direction="e">
                      {item}
                    </Tooltip>
                  ) : (
                    item
                  )}
                </li>
                {repository && link.section === "prototypes" ? (
                  <WorkspaceInbox
                    key={data.inboxPreviewScope}
                    collapsed={collapsed}
                    data={data}
                    inboxPreview={inboxPreview}
                    onInboxClick={onInboxClick}
                  />
                ) : null}
              </Fragment>
            )
          })}
          {!repository ? (
            <WorkspaceInbox
              key={data.inboxPreviewScope}
              collapsed={collapsed}
              data={data}
              inboxPreview={inboxPreview}
              onInboxClick={onInboxClick}
            />
          ) : null}
        </ul>
      </nav>
    </WorkspaceNavigation>
  )
}
