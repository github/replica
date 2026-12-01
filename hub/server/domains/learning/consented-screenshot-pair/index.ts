import type { findConsentedAgentScreenshots } from "../../../repositories/agent-screenshots/find-consented-agent-screenshots/index.ts"
import { consentedScreenshot } from "../consented-screenshot/index.ts"

// Leaves out each screenshot the current consent does not cover.
export function consentedScreenshotPair(
  consented: Awaited<ReturnType<typeof findConsentedAgentScreenshots>>,
  screenshots: Partial<
    Record<"before" | "after", { sha256: string; route: string; consentGrantId?: string }>
  >,
) {
  const before = consentedScreenshot(consented, screenshots.before)
  const after = consentedScreenshot(consented, screenshots.after)
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) }
}
