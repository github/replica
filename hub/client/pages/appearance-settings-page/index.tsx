import { useId } from "react"

import { FormControl, Radio, RadioGroup } from "@primer/react"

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

      <RadioGroup
        name={id}
        onChange={(value) => {
          const option = data.options.find((choice) => choice.value === value)
          if (option) onColorModeChange(option.value)
        }}
      >
        <RadioGroup.Label>{data.themeLabel}</RadioGroup.Label>
        {data.options.map((option) => (
          <FormControl key={option.value}>
            <Radio value={option.value} checked={colorMode === option.value} />
            <FormControl.Label>{option.label}</FormControl.Label>
            <FormControl.Caption>{option.description}</FormControl.Caption>
          </FormControl>
        ))}
      </RadioGroup>
    </section>
  )
}
