import { MarkGithubIcon, OrganizationIcon, PersonIcon } from "@primer/octicons-react"
import { Button, Heading, Text } from "@primer/react"
import { useEffect, useId, useState, type CSSProperties } from "react"

import { HubAlert } from "@components/hub-alert"
import { HubToast } from "@components/hub-toast"
import { ReplicaLogo } from "@components/replica-logo"
import type { HubResolvedColorMode } from "@hooks/use-hub-theme/context"

import { AsciiGradient } from "./ascii-gradient"
import type { HomeIndexPageData } from "./types"

import "./styles.css"

const HOME_COLOR_THEMES = {
  dark: {
    backgroundColor: "#000000",
    controlBorderColor: "#5fed83",
    controlColor: "#ffffff",
    palettes: [
      { pixelColor: "#258b48", highlightColor: "#47b966" },
      { pixelColor: "#0d6731", highlightColor: "#8cf2a6" },
      { pixelColor: "#0377ff", highlightColor: "#80ccff" },
      { pixelColor: "#8534f3", highlightColor: "#c898fd" },
      { pixelColor: "#0e4a2e", highlightColor: "#bfffd1" },
    ],
  },
  light: {
    backgroundColor: "#f2f5f3",
    controlBorderColor: "#0d6731",
    controlColor: "#0d3024",
    palettes: [
      { pixelColor: "#08872b", highlightColor: "#5fed83" },
      { pixelColor: "#0d6731", highlightColor: "#8cf2a6" },
      { pixelColor: "#0377ff", highlightColor: "#80ccff" },
      { pixelColor: "#8534f3", highlightColor: "#c898fd" },
      { pixelColor: "#0d3024", highlightColor: "#8cf2a6" },
    ],
  },
} as const

export function HomeIndexPage({
  colorMode,
  data,
}: {
  colorMode: HubResolvedColorMode
  data: HomeIndexPageData
}) {
  const colorTheme = HOME_COLOR_THEMES[colorMode]
  const initialPalette = colorTheme.palettes[0]
  const headingId = useId()
  const signInFormPrefix = useId()
  const [paused, setPaused] = useState(false)
  const [eyebrowAnimated, setEyebrowAnimated] = useState(true)
  const [eyebrowSequence, setEyebrowSequence] = useState(0)
  const eyebrowText = eyebrowSequence % 2 === 0 ? data.badge : data.badgeAlternate

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    let timer: number | undefined

    function updatePlayback() {
      window.clearInterval(timer)
      timer = undefined
      const enabled = !paused && !reducedMotion.matches && !document.hidden
      setEyebrowAnimated(enabled)
      if (enabled) {
        timer = window.setInterval(() => setEyebrowSequence((sequence) => sequence + 1), 6000)
      }
    }

    updatePlayback()
    reducedMotion.addEventListener("change", updatePlayback)
    document.addEventListener("visibilitychange", updatePlayback)

    return () => {
      window.clearInterval(timer)
      reducedMotion.removeEventListener("change", updatePlayback)
      document.removeEventListener("visibilitychange", updatePlayback)
    }
  }, [paused])

  return (
    <main className="home">
      <div className="home__content">
        <header className="home__header">
          <ReplicaLogo />
        </header>

        <div className="home__body">
          <section className="home__hero" aria-labelledby={headingId}>
            <Text
              as="p"
              className="home__eyebrow home__reveal"
              style={{ "--home-reveal-delay": "0ms" } as CSSProperties}
            >
              {eyebrowAnimated ? (
                <span
                  key={eyebrowSequence}
                  className="home__eyebrow-typed"
                  style={
                    {
                      "--home-eyebrow-delay": eyebrowSequence === 0 ? "1000ms" : "0ms",
                      "--home-eyebrow-steps": eyebrowText.length,
                    } as CSSProperties
                  }
                >
                  {eyebrowText}
                </span>
              ) : (
                <span>{eyebrowText}</span>
              )}
            </Text>

            <Heading
              as="h1"
              id={headingId}
              className="home__heading home__reveal"
              style={{ "--home-reveal-delay": "0ms" } as CSSProperties}
            >
              {data.heading}
            </Heading>

            <Text
              as="p"
              className="home__description home__reveal"
              style={{ "--home-reveal-delay": "500ms" } as CSSProperties}
            >
              {data.description}
            </Text>

            {data.alert ? (
              <div className="home__alert">
                <HubAlert title={data.alert} variant="warning" layout="compact" />
              </div>
            ) : null}

            {data.notice ? <HubToast title={data.notice} /> : null}

            {data.signInActions.map((action) => (
              <form
                action={action.path}
                method="post"
                id={`${signInFormPrefix}-${action.provider}`}
                key={action.provider}
              >
                {data.signInReturnTo ? (
                  <input type="hidden" name="return_to" value={data.signInReturnTo} />
                ) : null}
              </form>
            ))}

            {data.signInActions.length ? (
              <div
                className="home__reveal"
                style={{ "--home-reveal-delay": "750ms" } as CSSProperties}
              >
                <div className="home__actions">
                  {data.signInActions.map((action) => {
                    const SignInIcon =
                      action.provider === "github"
                        ? MarkGithubIcon
                        : action.provider === "local"
                          ? PersonIcon
                          : OrganizationIcon
                    return (
                      <Button
                        type="submit"
                        variant="primary"
                        size="large"
                        leadingVisual={SignInIcon}
                        form={`${signInFormPrefix}-${action.provider}`}
                        key={action.provider}
                      >
                        {action.label}
                      </Button>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </section>
        </div>
        <footer className="home__footer">
          <Text as="p" className="home__footer-note">
            {data.footerNote}
          </Text>
        </footer>
      </div>

      <AsciiGradient
        backgroundColor={colorTheme.backgroundColor}
        className="home__art"
        controlBorderColor={colorTheme.controlBorderColor}
        controlColor={colorTheme.controlColor}
        highlightColor={initialPalette.highlightColor}
        palettes={colorTheme.palettes}
        pauseLabel={data.pauseAnimationLabel}
        pixelColor={initialPalette.pixelColor}
        resumeLabel={data.resumeAnimationLabel}
        onPauseChange={setPaused}
      />
    </main>
  )
}
