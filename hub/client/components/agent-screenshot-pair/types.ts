export interface AgentScreenshotPairProps {
  before: string | null
  after: string | null
  /** Names the Build in each image's description, such as "Checkout, Build 12". */
  label: string
}

export interface AgentScreenshotProps {
  alt: string
  caption: string
  src: string
}
