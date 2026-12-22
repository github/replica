import { HostConfig } from "adaptivecards"

import type { ColorScheme } from "./types"

interface Palette {
  surface: string
  emphasis: string
  foreground: string
  subtle: string
  accent: string
  accentSubtle: string
  good: string
  warning: string
  attention: string
  separator: string
  goodBackground: string
  warningBackground: string
  attentionBackground: string
  accentBackground: string
}

const palettes: Record<ColorScheme, Palette> = {
  light: {
    surface: "#FFFFFF",
    emphasis: "#F5F5F5",
    foreground: "#242424",
    subtle: "#616161",
    accent: "#5B5FC7",
    accentSubtle: "#4F52B2",
    good: "#0E700E",
    warning: "#835B00",
    attention: "#C4314B",
    separator: "#E0E0E0",
    goodBackground: "#E7F2DA",
    warningBackground: "#FDF3E0",
    attentionBackground: "#FDE7E9",
    accentBackground: "#E8EBFA",
  },
  dark: {
    surface: "#292929",
    emphasis: "#333333",
    foreground: "#FFFFFF",
    subtle: "#ADADAD",
    accent: "#9299F7",
    accentSubtle: "#A6ABF9",
    good: "#6CCB5F",
    warning: "#FDCF6D",
    attention: "#F1707B",
    separator: "#424242",
    goodBackground: "#1B3A1B",
    warningBackground: "#3D3000",
    attentionBackground: "#4B1D25",
    accentBackground: "#383966",
  },
}

/** Foreground colors for one container style. */
function foregrounds(palette: Palette) {
  return {
    default: { default: palette.foreground, subtle: palette.subtle },
    dark: { default: "#242424", subtle: "#616161" },
    light: { default: "#FFFFFF", subtle: "#F5F5F5" },
    accent: { default: palette.accent, subtle: palette.accentSubtle },
    good: { default: palette.good, subtle: palette.good },
    warning: { default: palette.warning, subtle: palette.warning },
    attention: { default: palette.attention, subtle: palette.attention },
  }
}

function containerStyle(palette: Palette, backgroundColor: string) {
  return { backgroundColor, foregroundColors: foregrounds(palette) }
}

/**
 * Teams-like Adaptive Card host settings: 14px text, 16px card padding, brand accent buttons and
 * a system font that inherits from the surface. The sizes follow the published Teams host config.
 */
function createHostConfig(scheme: ColorScheme) {
  const palette = palettes[scheme]

  return new HostConfig({
    supportsInteractivity: true,
    fontFamily: "inherit",
    fontSizes: { small: 12, default: 14, medium: 14, large: 18, extraLarge: 24 },
    fontWeights: { lighter: 300, default: 400, bolder: 600 },
    lineHeights: { small: 16, default: 20, medium: 20, large: 24, extraLarge: 32 },
    spacing: { small: 8, default: 12, medium: 16, large: 20, extraLarge: 24, padding: 16 },
    separator: { lineThickness: 1, lineColor: palette.separator },
    imageSizes: { small: 32, medium: 52, large: 100 },
    containerStyles: {
      default: containerStyle(palette, palette.surface),
      emphasis: containerStyle(palette, palette.emphasis),
      good: containerStyle(palette, palette.goodBackground),
      warning: containerStyle(palette, palette.warningBackground),
      attention: containerStyle(palette, palette.attentionBackground),
      accent: containerStyle(palette, palette.accentBackground),
    },
    actions: {
      maxActions: 6,
      spacing: "default",
      buttonSpacing: 8,
      showCard: { actionMode: "inline", inlineTopMargin: 16 },
      actionsOrientation: "horizontal",
      actionAlignment: "left",
      iconPlacement: "leftOfTitle",
    },
    inputs: {
      label: {
        requiredInputs: { weight: "bolder", suffix: " *", suffixColor: "attention" },
        optionalInputs: { weight: "bolder" },
      },
      errorMessage: { size: "small", color: "attention" },
    },
  })
}

export const hostConfigs: Record<ColorScheme, HostConfig> = {
  light: createHostConfig("light"),
  dark: createHostConfig("dark"),
}
