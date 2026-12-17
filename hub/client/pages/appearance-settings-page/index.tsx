import { useId } from "react"

import { FormControl, Radio, RadioGroup } from "@primer/react-brand"

import { HubContentPageHeader } from "@components/hub-content-page-header"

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
      <HubContentPageHeader headingAs="h1" title={data.heading} description={data.description} />

      <RadioGroup id={id} className="appearance-settings-page__options">
        <RadioGroup.Label>{data.themeLabel}</RadioGroup.Label>
        {data.options.map((option) => (
          <FormControl key={option.value} id={`${id}-${option.value}`}>
            <Radio
              name={id}
              value={option.value}
              checked={colorMode === option.value}
              onChange={() => onColorModeChange(option.value)}
            />
            <FormControl.Label>{option.label}</FormControl.Label>
            <FormControl.Hint>{option.description}</FormControl.Hint>
          </FormControl>
        ))}
      </RadioGroup>
    </section>
  )
}
