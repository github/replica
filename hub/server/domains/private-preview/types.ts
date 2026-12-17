import type { PrivatePreviewAddress } from "../../utils/private-preview-address/index.ts"
import { maximumDistFileBytes } from "../build-artifacts/constants.ts"

export const privatePreviewManifestPath = "dist/replica-preview-base.json"
export const maximumPrivatePreviewManifestBytes = 256
export const maximumPrivatePreviewFileBytes = maximumDistFileBytes
export const grantLifetime = 30_000
export const sessionLifetime = 8 * 60 * 60_000
export const buildMarkerLifetime = 24 * 60 * 60_000
export const resumeTokenPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/
// Fits a 2,048-byte renewal path and 2,048-byte query after JSON escaping and signing.
export const maximumResumeTokenLength = 12_000
export const readerExchangePath = "/api/private-preview/reader/exchange"
export const readerAuthorizePath = "/api/private-preview/reader/file"
export const readerReusePath = "/api/private-preview/reader/reuse"

export const previewTokenPattern = /^[A-Za-z0-9_-]{43}$/
export const previewDigestPattern = /^[0-9a-f]{64}$/
export const previewStorageKeyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export interface PrivatePreviewTarget {
  buildId: string
  repositoryId: string
  startPage: string
}

export interface PrivatePreviewFile {
  storageKey: string
  byteLength: number
  path: string
}

export interface PrivatePreviewIntent {
  id: string
  buildId: string
  expiresAt: Date
}

export interface PrivatePreviewAuthority {
  launchDeadline(): Promise<Date>
  // Checks the session, exact Build and scope without GitHub, so a reader session can be reused.
  locateInline(
    session: string,
    address: PrivatePreviewAddress,
    buildId: string,
  ): Promise<{ startPage: string } | null>
  launch(
    session: string,
    address: PrivatePreviewAddress,
    buildId: string,
  ): Promise<"allowed" | "denied" | "incompatible">
  issue(
    session: string,
    address: PrivatePreviewAddress,
    challengeDigest: string,
    intent: PrivatePreviewIntent,
  ): Promise<string | null>
  exchange(
    grant: string,
    address: PrivatePreviewAddress,
    challengeDigest: string,
  ): Promise<{ access: string; startPage: string; buildId: string } | null>
  // Reads which Hub session and Build a reader session belongs to, without checking access.
  readerSession(access: string): Promise<{ sessionDigest: string; buildId: string } | null>
  authorizeFile(
    access: string,
    address: PrivatePreviewAddress,
    path: string,
    allowEntryPointFallback: boolean,
  ): Promise<PrivatePreviewFile | "session-ended" | null>
}
