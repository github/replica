export type Platform = "slack" | "teams"

export type JsonObject = { [key: string]: unknown }

/** A Block Kit block. Production payloads keep their original structure. */
export type SlackBlock = JsonObject & { type: string }

/** A Block Kit modal view, as passed to `views.open`. */
export type SlackModalView = JsonObject & { type: "modal"; blocks: SlackBlock[] }

/** An Adaptive Card, as sent to Microsoft Teams. */
export type AdaptiveCardPayload = JsonObject & { type: "AdaptiveCard"; version: string }

export interface Person {
  name: string
  kind?: "person" | "app"
  /** Avatar background, as a CSS color. */
  color?: string
}

export interface SidebarItem {
  label: string
  active?: boolean
  unread?: boolean
}

export interface SidebarSection {
  title: string
  items: SidebarItem[]
}

/** The workspace around the messages. Each platform shell decides how to draw it. */
export interface SceneChrome {
  /** The Slack workspace or Teams organization. */
  workspace: string
  conversation: { name: string; kind: "channel" | "direct"; topic?: string }
  sidebar: SidebarSection[]
  colorScheme?: "light" | "dark"
}

export interface MessageBase {
  id: string
  author: Person
  /** Display text such as "9:41 AM". */
  time: string
  text?: string
  /** Slack's "Only visible to you" and Teams' private bot reply. */
  ephemeral?: boolean
}

export interface SlackMessage extends MessageBase {
  blocks?: SlackBlock[]
}

export interface TeamsMessage extends MessageBase {
  card?: AdaptiveCardPayload
}

export interface TeamsDialog {
  title: string
  width?: "small" | "medium" | "large"
  card: AdaptiveCardPayload
}

/** What happens when someone uses a button, menu or other interactive element. */
export type SceneAction = { goTo: string } | { open: string } | { close: true } | { toast: string }

export interface SceneBase {
  /** Unique within its platform. Used in the route, `/#/<platform>/<id>`. */
  id: string
  title: string
  description?: string
  chrome: SceneChrome
  /**
   * Keyed by the Slack `action_id` or the Teams action `id`. Elements that are not listed
   * stay visible but do nothing.
   */
  actions?: Record<string, SceneAction>
  /** An overlay key to show when the scene opens. */
  initialOverlay?: string
  /** Where the payloads came from, such as "app/slack/messages/welcome.ts at 1a2b3c4". */
  provenance?: string
  /** Names the parts of the chrome or interaction that approximate the real product. */
  approximations?: string[]
}

export interface SlackScene extends SceneBase {
  platform: "slack"
  messages: SlackMessage[]
  overlays?: Record<string, SlackModalView>
}

export interface TeamsScene extends SceneBase {
  platform: "teams"
  messages: TeamsMessage[]
  overlays?: Record<string, TeamsDialog>
}

export type Scene = SlackScene | TeamsScene

export function defineScene<S extends Scene>(scene: S): S {
  return scene
}

export const platformLabels: Record<Platform, string> = { slack: "Slack", teams: "Microsoft Teams" }
