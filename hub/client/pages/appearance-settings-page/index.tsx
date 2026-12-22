import { useId } from "react"

import { FormControl, Radio, RadioGroup } from "@primer/react"

import { SettingsHeading } from "@components/settings-heading"

import type { AppearanceColorMode, AppearanceSettingsPageData } from "./types"
import "./styles.css"

/** Lets each person choose whether Hub follows the system, light, or dark theme. */
export function AppearanceSettingsPage({
  colorMode,
  data,
  onColorModeChange,
}: {
  colorMode: AppearanceColorMode
  data: AppearanceSettingsPageData
  onColorModeChange: (mode: AppearanceColorMode) => void
}) {
  const id = useId()
  return (
    <section className="appearance-settings-page">
      <SettingsHeading title={data.heading} description={data.description} />

      <RadioGroup
        name={id}
        onChange={(value) => {
          const option = data.options.find((choice) => choice.value === value)
          if (option) onColorModeChange(option.value)
        }}
      >
        <RadioGroup.Label>{data.themeLabel}</RadioGroup.Label>
        <div className="appearance-settings-page__options">
          {data.options.map((option) => {
            return (
              // The radio stays the keyboard and screen-reader control; this only widens its click target to the card.
              <div
                key={option.value}
                className="appearance-settings-page__option"
                onClick={(event) => {
                  if (event.target instanceof Element && event.target.closest("label, input"))
                    return
                  if (colorMode !== option.value) onColorModeChange(option.value)
                }}
              >
                <ThemePreview mode={option.value} />
                <FormControl className="appearance-settings-page__choice">
                  <Radio value={option.value} checked={colorMode === option.value} />
                  <FormControl.Label>{option.label}</FormControl.Label>
                  <FormControl.Caption>{option.description}</FormControl.Caption>
                </FormControl>
              </div>
            )
          })}
        </div>
      </RadioGroup>
    </section>
  )
}

function ThemePreview({ mode }: { mode: AppearanceColorMode }) {
  if (mode === "auto") {
    return (
      <span className="appearance-preview appearance-preview--split" aria-hidden="true">
        <PreviewScreen theme="light" />
        <PreviewScreen theme="dark" />
      </span>
    )
  }
  return (
    <span className="appearance-preview" aria-hidden="true">
      <PreviewScreen theme={mode} />
    </span>
  )
}

function PreviewScreen({ theme }: { theme: "light" | "dark" }) {
  return (
    <span
      className="appearance-preview__screen"
      data-color-mode={theme}
      data-light-theme="light"
      data-dark-theme="dark"
    >
      <span className="appearance-preview__header">
        <span className="appearance-preview__pill" />
        <span className="appearance-preview__pill" />
        <span className="appearance-preview__pill" />
      </span>
      <span className="appearance-preview__body">
        <span className="appearance-preview__pill appearance-preview__pill--title" />
        <span className="appearance-preview__content">
          <span className="appearance-preview__box">
            <span className="appearance-preview__row">
              <span className="appearance-preview__pill appearance-preview__pill--success" />
            </span>
          </span>
          <span className="appearance-preview__side" />
        </span>
      </span>
    </span>
  )
}
