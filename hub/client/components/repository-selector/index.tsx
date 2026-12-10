import { CheckIcon, RepoIcon } from "@primer/octicons-react"
import { ActionList, ActionMenu, IconButton, Spinner, VisuallyHidden } from "@primer/react"

import type { RepositorySelectorRepository, RepositorySelectorStatus } from "./types"

import "./styles.css"

/** Switches between repositories already available in Replica Hub. */
export function RepositorySelector({
  ariaLabel,
  collapsed = false,
  menuLabel,
  repositories,
  selectedRepositoryId,
  emptyLabel,
  status,
}: {
  ariaLabel: string
  collapsed?: boolean
  menuLabel: string
  repositories: RepositorySelectorRepository[]
  selectedRepositoryId: string | null
  emptyLabel?: string
  status?: RepositorySelectorStatus
}) {
  const selectedRepository = repositories.find(
    (repository) => repository.id === selectedRepositoryId,
  )
  const disabled = Boolean(emptyLabel && repositories.length === 0 && !status)

  return (
    <div className={`repository-selector${collapsed ? " repository-selector--collapsed" : ""}`}>
      <ActionMenu>
        {collapsed ? (
          <ActionMenu.Anchor>
            <IconButton
              className="repository-selector__trigger"
              icon={RepoIcon}
              variant="invisible"
              size="large"
              aria-label={ariaLabel}
              disabled={disabled}
            />
          </ActionMenu.Anchor>
        ) : (
          <ActionMenu.Button
            className="repository-selector__trigger"
            size="large"
            block
            alignContent="start"
            aria-label={ariaLabel}
            leadingVisual={RepoIcon}
            disabled={disabled}
          >
            <span className="repository-selector__name">
              {selectedRepository?.nameWithOwner ?? emptyLabel}
            </span>
          </ActionMenu.Button>
        )}
        <ActionMenu.Overlay width="medium" align="start">
          <ActionList>
            <ActionList.Group>
              <ActionList.GroupHeading>{menuLabel}</ActionList.GroupHeading>
              {status?.loading ? (
                <ActionList.Item disabled>
                  <ActionList.LeadingVisual>
                    <Spinner size="small" srText={null} />
                  </ActionList.LeadingVisual>
                  {status.loadingLabel}
                </ActionList.Item>
              ) : status?.failed ? (
                <>
                  <ActionList.Item disabled>{status.errorLabel}</ActionList.Item>
                  <ActionList.Item onSelect={() => status.onRetry?.()}>
                    {status.retryLabel}
                  </ActionList.Item>
                </>
              ) : null}
              {repositories.map((repository) => {
                const selected = repository.id === selectedRepositoryId
                return (
                  <ActionList.LinkItem
                    key={repository.id}
                    href={repository.path}
                    aria-current={selected ? "page" : undefined}
                  >
                    <ActionList.LeadingVisual>
                      {selected ? <CheckIcon /> : <RepoIcon />}
                    </ActionList.LeadingVisual>
                    {repository.nameWithOwner}
                  </ActionList.LinkItem>
                )
              })}
            </ActionList.Group>
          </ActionList>
        </ActionMenu.Overlay>
      </ActionMenu>
      {status?.loading || status?.failed ? (
        <VisuallyHidden role="status">
          {status.loading ? status.loadingLabel : status.errorLabel}
        </VisuallyHidden>
      ) : null}
    </div>
  )
}
