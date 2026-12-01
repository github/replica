import type { findConsentedAgentScreenshots } from "../../../repositories/agent-screenshots/find-consented-agent-screenshots/index.ts"

/** Only show an image still stored under the original consent grant. */
export function consentedScreenshot(
  consented: Awaited<ReturnType<typeof findConsentedAgentScreenshots>>,
  screenshot?: { sha256: string; route: string; consentGrantId?: string },
) {
  if (!screenshot || !consented) return undefined
  if (screenshot.consentGrantId !== consented.grantId) return undefined
  if (!consented.storageKeys.has(screenshot.sha256)) return undefined
  return { sha256: screenshot.sha256, route: screenshot.route }
}
