import { useId } from "react"

import { FormControl, PageHeader, Radio, RadioGroup, Text } from "@primer/react"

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
      <PageHeader>
        <PageHeader.TitleArea>
          <PageHeader.Title as="h1">{data.heading}</PageHeader.Title>
        </PageHeader.TitleArea>
        <PageHeader.Description>
          <Text as="p" size="medium" className="primer-text-muted">
            {data.description}
          </Text>
        </PageHeader.Description>
      </PageHeader>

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
