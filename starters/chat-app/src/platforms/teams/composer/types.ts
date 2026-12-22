export interface ComposerProps {
  /** A channel composer starts a post. A direct composer types a message. */
  conversationKind: "channel" | "direct"
}
