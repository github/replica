import { ArrowUpRightIcon, GitBranchIcon } from "@primer/octicons-react"
import { Avatar, Label } from "@primer/react"
import { Card } from "@primer/react/experimental"

import { BuildStateLabel } from "@components/build-state-label"
import { ScrollingScreenshot } from "@components/scrolling-screenshot"
import { screenshotViewportStyles } from "@utils/screenshot-viewports"
import { getUserAvatarProps } from "@utils/user-avatar-props"

import type { PrototypeCardData } from "./types"

import "./styles.css"

/** Shows one prototype branch and its latest reviewable Build. */
export function PrototypeCard({
  layout = "gallery",
  prototype,
  passingLabel,
  notPassingLabel,
  noBuildLabel,
  showBuildStatus = true,
}: {
  layout?: "gallery" | "list"
  prototype: PrototypeCardData
  passingLabel: string
  notPassingLabel: string
  noBuildLabel: string
  showBuildStatus?: boolean
}) {
  const avatar = (
    <Avatar
      {...getUserAvatarProps(prototype.author.avatarUrl)}
      size={layout === "gallery" ? 28 : 24}
    />
  )
  const preview = (
    <div className="prototype-card__preview" style={screenshotViewportStyles.desktop}>
      {prototype.reviewBuild ? (
        <ScrollingScreenshot
          src={prototype.reviewBuild.screenshotSrc}
          darkSrc={prototype.reviewBuild.darkScreenshotSrc}
          alt={prototype.reviewBuild.screenshotAlt}
        />
      ) : (
        <span className="prototype-card__fallback">
          <GitBranchIcon size={32} />
          <span>{prototype.previewFallbackLabel}</span>
        </span>
      )}
    </div>
  )
  const title = prototype.path ? (
    <a href={prototype.path} className="prototype-card__review-link">
      {prototype.name}
    </a>
  ) : (
    <span>{prototype.name}</span>
  )

  if (layout === "list") {
    const latestBuild = prototype.latestBuild
    const state = latestBuild?.state
    const buildStatus =
      state === "successful" || state === "failed" ? (
        <Label
          variant={state === "successful" ? "success" : "danger"}
          size="small"
          className="prototype-card__build-label"
        >
          {state === "successful" ? passingLabel : notPassingLabel}
        </Label>
      ) : latestBuild ? (
        <BuildStateLabel state={latestBuild.state} label={latestBuild.stateLabel} />
      ) : (
        <span className="prototype-card__no-build">{noBuildLabel}</span>
      )

    return (
      <tr className="prototype-card prototype-card--list">
        <td>
          <div className="prototype-card__list-identity">
            {preview}
            <span className="prototype-card__list-title">{title}</span>
          </div>
        </td>
        <td>
          {prototype.author.url ? (
            <a href={prototype.author.url} className="prototype-card__list-owner">
              {avatar}
              <span className="prototype-card__list-owner-name">{prototype.author.ownerLabel}</span>
            </a>
          ) : (
            <span className="prototype-card__list-owner">
              {avatar}
              {prototype.author.ownerLabel}
            </span>
          )}
        </td>
        {showBuildStatus ? <td>{buildStatus}</td> : null}
      </tr>
    )
  }

  return (
    <Card
      className="prototype-card prototype-card--gallery"
      data-layout="gallery"
      padding="condensed"
    >
      {preview}

      <div className="prototype-card__footer">
        {prototype.author.url ? (
          <a
            href={prototype.author.url}
            className="prototype-card__author-avatar-link"
            aria-label={prototype.author.label}
          >
            {avatar}
          </a>
        ) : (
          avatar
        )}

        <div className="prototype-card__metadata">
          <Card.Heading as="h2" className="prototype-card__branch-name">
            {prototype.path ? (
              <Card.Link href={prototype.path} fullCardHitArea>
                {prototype.name}
              </Card.Link>
            ) : (
              prototype.name
            )}
          </Card.Heading>

          {prototype.author.url ? (
            <a href={prototype.author.url} className="prototype-card__author-link">
              {prototype.author.ownerLabel}
            </a>
          ) : (
            <span className="prototype-card__author">{prototype.author.label}</span>
          )}
        </div>

        {prototype.path ? (
          <ArrowUpRightIcon className="prototype-card__arrow" size={16} aria-hidden="true" />
        ) : null}
      </div>
    </Card>
  )
}
