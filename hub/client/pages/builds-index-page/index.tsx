import { GitCommitIcon, PackageIcon } from "@primer/octicons-react"
import { Avatar, Link, PageHeader, Stack, Text, Timeline } from "@primer/react"
import { Blankslate } from "@primer/react/experimental"

import { BuildStateLabel } from "@components/build-state-label"
import type { BuildState } from "@components/build-state-label/types"
import { CopyBuildLinkButton } from "@features/copy-build-link-button"
import { PrototypeWorkspace } from "@features/prototype-workspace"
import { getUserAvatarProps } from "@utils/user-avatar-props"
import { withControlQuery } from "@utils/prototype-controls-url/with-control-query"
import { withViewMode } from "@utils/prototype-controls-url/with-view-mode"

import type { BuildsIndexPageData } from "./types"

import "./styles.css"

const badgeVariants: Partial<Record<BuildState, "success" | "danger" | "attention">> = {
  successful: "success",
  failed: "danger",
  running: "attention",
}

/** Lists every Build recorded for one prototype branch. */
export function BuildsIndexPage({
  data,
  controlQuery = "",
  fullScreenPreview = true,
  preferenceError = "",
}: {
  data: BuildsIndexPageData
  /** Current Options settings, kept on Build and pagination links. */
  controlQuery?: string
  /** Copied Build links open the preview without Hub's interface when set. */
  fullScreenPreview?: boolean
  preferenceError?: string
}) {
  function controlPath(path: string) {
    const url = new URL(withControlQuery(path, controlQuery))
    return `${url.pathname}${url.search}${url.hash}`
  }

  return (
    <PrototypeWorkspace data={data}>
      <Stack gap="normal">
        <PageHeader>
          <PageHeader.TitleArea>
            <PageHeader.Title as="h2">{data.buildsHeading}</PageHeader.Title>
          </PageHeader.TitleArea>
        </PageHeader>
        {preferenceError ? <p role="alert">{preferenceError}</p> : null}

        {data.builds.length === 0 ? (
          <Blankslate spacious role="status" aria-live="polite">
            <Blankslate.Visual aria-hidden="true">
              <GitCommitIcon size={24} />
            </Blankslate.Visual>
            <Blankslate.Description>{data.emptyLabel}</Blankslate.Description>
          </Blankslate>
        ) : (
          <Timeline className="build-history__timeline" aria-label={data.buildsHeading}>
            {data.builds.map((build) => (
              <Timeline.Item key={build.number}>
                <Timeline.Badge variant={badgeVariants[build.state]}>
                  <PackageIcon aria-hidden="true" />
                </Timeline.Badge>
                <Timeline.Body className="build-history__body">
                  <time dateTime={build.createdAt}>
                    <span className="build-history__entry">
                      <span className="build-history__heading">
                        {build.path ? (
                          <Link
                            inline
                            href={controlPath(build.path)}
                            className="build-history__build-link"
                          >
                            {build.numberLabel}
                          </Link>
                        ) : (
                          <Text className="build-history__build-link">{build.numberLabel}</Text>
                        )}

                        <BuildStateLabel state={build.state} label={build.stateLabel} />

                        {build.path ? (
                          <CopyBuildLinkButton
                            url={withViewMode(
                              withControlQuery(build.path, controlQuery),
                              fullScreenPreview,
                            )}
                            buildNumber={build.number}
                          />
                        ) : null}
                      </span>

                      <span className="build-history__meta">
                        <Text size="small" title={build.commitSha ?? undefined}>
                          {build.commitLabel}
                        </Text>

                        {build.author.url ? (
                          <Link inline href={build.author.url} className="build-history__author">
                            <Avatar
                              {...getUserAvatarProps(
                                build.author.avatarUrl,
                                "build-history__avatar",
                              )}
                              size={32}
                            />

                            {build.author.label}
                          </Link>
                        ) : (
                          <Text size="small" className="build-history__author build-history__state">
                            <Avatar
                              {...getUserAvatarProps(
                                build.author.avatarUrl,
                                "build-history__avatar",
                              )}
                              size={32}
                            />
                            {build.author.label}
                          </Text>
                        )}

                        <Text size="small">{build.createdLabel}</Text>
                      </span>
                    </span>
                  </time>
                </Timeline.Body>
              </Timeline.Item>
            ))}
          </Timeline>
        )}

        {data.newestPagePath || data.nextPagePath ? (
          <Stack direction="horizontal" align="center" justify="space-between" gap="normal">
            {data.newestPagePath ? (
              <Link inline href={controlPath(data.newestPagePath)}>
                {data.newestPageLabel}
              </Link>
            ) : (
              <span />
            )}

            {data.nextPagePath ? (
              <Link inline href={controlPath(data.nextPagePath)}>
                {data.nextPageLabel}
              </Link>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </PrototypeWorkspace>
  )
}
