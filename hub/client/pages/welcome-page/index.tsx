import { useState } from "react"

import { BookIcon, LinkExternalIcon, PlusIcon, QuestionIcon } from "@primer/octicons-react"
import { Button, Heading, Link, Text } from "@primer/react"
import { Card } from "@primer/react/experimental"

import { HubAlert } from "@components/hub-alert"
import { HubToast } from "@components/hub-toast"
import { HubWorkspace } from "@features/hub-workspace"

import type { WelcomePageData } from "./types"
import "./styles.css"

export function WelcomePage({ data }: { data: WelcomePageData }) {
  const [failedVideoUrl, setFailedVideoUrl] = useState<string | null>(null)
  const createPath =
    data.createPath === undefined ? data.workspace.repository?.newPrototypePath : data.createPath
  const resources = [
    {
      icon: BookIcon,
      label: data.readmeLabel,
      description: data.readmeDescription,
      path: data.readmePath,
      external: true,
    },
    {
      icon: QuestionIcon,
      label: data.setupLabel,
      description: data.setupDescription,
      path: data.setupPath,
      external: true,
    },
    {
      icon: PlusIcon,
      label: data.createLabel,
      description: createPath ? data.createDescription : data.createUnavailable,
      path: createPath,
      external: false,
    },
  ]

  return (
    <HubWorkspace data={data.workspace}>
      <div className="welcome-page-shell">
        <article className="welcome-page">
          <div className="welcome-page__content welcome-page__content--top">
            {data.notice ? <HubToast title={data.notice} /> : null}

            <header className="welcome-page__introduction">
              <Heading as="h1" variant="large" className="welcome-page__heading">
                {data.heading}
              </Heading>
              <Text as="p" size="large" className="welcome-page__description">
                {data.description}
              </Text>
            </header>

            <section className="welcome-page__card welcome-page__media">
              {data.videoEmbedUrl ? (
                <iframe
                  key={data.videoEmbedUrl}
                  className="welcome-page__video-embed"
                  src={data.videoEmbedUrl}
                  aria-labelledby="welcome-video-heading"
                  allow="encrypted-media; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              ) : data.videoUrl ? (
                <video
                  key={data.videoUrl}
                  className="welcome-page__video"
                  src={data.videoUrl}
                  poster={data.videoPosterUrl ?? undefined}
                  controls
                  playsInline
                  preload="metadata"
                  aria-label={data.videoLabel}
                  onError={() => setFailedVideoUrl(data.videoUrl)}
                />
              ) : (
                <div className="welcome-page__video-placeholder">
                  <Text as="p" className="welcome-page__card-description">
                    {data.videoUnavailable}
                  </Text>
                </div>
              )}
              <div className="welcome-page__video-copy">
                <Heading
                  as="h2"
                  id="welcome-video-heading"
                  variant="medium"
                  className="welcome-page__card-heading"
                >
                  {data.videoLabel}
                </Heading>
                <Text as="p" className="welcome-page__card-description">
                  {data.videoDescription}
                  {data.videoEmbedUrl && data.videoWatchUrl ? (
                    <>
                      {" "}
                      <Link inline href={data.videoWatchUrl} target="_blank" rel="noreferrer">
                        Watch on YouTube
                      </Link>
                      .
                    </>
                  ) : null}
                </Text>
                {data.videoUrl && failedVideoUrl === data.videoUrl ? (
                  <HubAlert title={data.videoFailed} variant="warning" />
                ) : null}
              </div>
            </section>
          </div>

          <div className="welcome-page__dither-band">
            <div className="welcome-page__content welcome-page__content--bottom">
              <section className="welcome-page__cards">
                {resources.map(({ icon, label, description, path, external }) => (
                  <Card key={label} padding="regular">
                    <Card.Icon icon={icon} />
                    <Card.Heading as="h2">
                      {path ? (
                        <Card.Link
                          href={path}
                          fullCardHitArea
                          target={external ? "_blank" : undefined}
                          rel={external ? "noreferrer" : undefined}
                        >
                          {label}
                          {external ? (
                            <>
                              {" "}
                              <LinkExternalIcon size={12} aria-hidden="true" />
                            </>
                          ) : null}
                        </Card.Link>
                      ) : (
                        label
                      )}
                    </Card.Heading>
                    <Card.Description>{description}</Card.Description>
                  </Card>
                ))}
              </section>

              {data.hidePath ? (
                <form action={data.hidePath} method="post" className="welcome-page__hide">
                  <input type="hidden" name="_method" value="patch" />

                  <Text
                    as="p"
                    id="welcome-hide-description"
                    className="welcome-page__hide-description"
                  >
                    {data.hideDescription}
                  </Text>
                  <Button
                    type="submit"
                    variant="invisible"
                    size="small"
                    aria-describedby="welcome-hide-description"
                  >
                    {data.hideLabel}
                  </Button>
                </form>
              ) : null}
            </div>
          </div>
        </article>
      </div>
    </HubWorkspace>
  )
}
