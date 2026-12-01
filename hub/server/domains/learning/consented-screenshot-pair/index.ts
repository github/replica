import type { findConsentedAgentScreenshots } from "../../../repositories/agent-screenshots/find-consented-agent-screenshots/index.ts"

export function consentedScreenshot(
  consented: Awaited<ReturnType<typeof findConsentedAgentScreenshots>>,
  screenshot?: { sha256: string; route: string; consentGrantId?: string },
) {
  if (!screenshot || !consented) return undefined
  if (screenshot.consentGrantId !== consented.grantId) return undefined
  if (!consented.storageKeys.has(screenshot.sha256)) return undefined
  return { sha256: screenshot.sha256, route: screenshot.route }
}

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
