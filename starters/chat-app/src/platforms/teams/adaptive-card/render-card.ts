import { AdaptiveCard, GlobalSettings, SerializationContext, ValidationEvent } from "adaptivecards"
import type { IValidationEvent } from "adaptivecards"

import type { AdaptiveCardPayload } from "@data/scenes/model"

import { hostConfigs } from "./host-config"
import { markdownToHtml } from "./markdown"
import type { ColorScheme, RenderedCard } from "./types"

/** The library only processes markdown when the host provides a processor. */
AdaptiveCard.onProcessMarkdown = (text, result) => {
  result.outputHtml = markdownToHtml(text)
  result.didProcess = true
}

// The card root is not interactive, so it should not be a tab stop.
GlobalSettings.setTabIndexAtCardRoot = false

/** Problems that stop a card from rendering. Unknown elements and actions only skip that part. */
const blockingEvents = new Set<ValidationEvent>([
  ValidationEvent.ActionTypeNotAllowed,
  ValidationEvent.CollectionCantBeEmpty,
  ValidationEvent.ElementTypeNotAllowed,
  ValidationEvent.InteractivityNotAllowed,
  ValidationEvent.InvalidPropertyValue,
  ValidationEvent.MissingCardType,
  ValidationEvent.PropertyCantBeNull,
  ValidationEvent.UnsupportedCardVersion,
])

const skippedEvents = new Set<ValidationEvent>([
  ValidationEvent.UnknownActionType,
  ValidationEvent.UnknownElementType,
])

/** A card the library cannot render. `problems` lists each parser or validation message. */
export class CardRenderError extends Error {
  readonly problems: string[]

  constructor(problems: string[]) {
    super(problems.join(" "))
    this.name = "CardRenderError"
    this.problems = problems
  }
}

/**
 * Parses and draws a card without attaching it to the page. Throws a `CardRenderError` for an
 * invalid card. Submit, execute, open-url and toggle actions report their `id` to `onAction`
 * and never navigate.
 */
export function renderCard(
  payload: AdaptiveCardPayload,
  colorScheme: ColorScheme,
  onAction: (actionId: string) => void,
): RenderedCard {
  const card = new AdaptiveCard()
  card.hostConfig = hostConfigs[colorScheme]

  const context = new SerializationContext()
  card.parse(payload, context)

  const events: IValidationEvent[] = []
  for (let index = 0; index < context.eventCount; index++) events.push(context.getEventAt(index))
  events.push(...card.validateProperties().validationEvents)

  const problems = events.filter((item) => blockingEvents.has(item.event))
  if (problems.length > 0) throw new CardRenderError(problems.map((item) => item.message))

  card.onExecuteAction = (action) => {
    if (action.id) onAction(action.id)
  }

  const element = card.render()
  if (!element) throw new CardRenderError(["The card has nothing to render."])

  const skipped = events.filter((item) => skippedEvents.has(item.event)).map((item) => item.message)
  return { element, skipped }
}
