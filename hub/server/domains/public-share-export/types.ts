import { z } from "zod"

import { normalizeStartPage } from "../../utils/normalize-start-page/index.ts"
import { privatePreviewAddress } from "../../utils/private-preview-address/index.ts"

/** Largest served file, matching the largest file a Build may contain. */
export const maximumPublicShareFileBytes = 100 * 1024 * 1024
// Matches a Build's dist limits: at most 2,000 files with package paths of up to 2,048 bytes.
export const maximumPublicShareFiles = 2_000
const maximumPublicSharePathBytes = 2_048
// Each entry needs at most twice its path (JSON escapes quotes) plus about 100 bytes of digest,
// size and punctuation.
export const maximumPublicShareManifestBytes =
  maximumPublicShareFiles * (2 * maximumPublicSharePathBytes + 128) + 4 * 1024
export const maximumPublicSharePolicyBytes = 4 * 1024
export const maximumPublicShareCookieLifetime = 30 * 24 * 60 * 60 * 1000
export const publicShareCookiePrefix = "__Secure-replica-share-"
export const openPublicShareProof = "open"
/** Shortest password, in Unicode code points after NFC normalization, a public share accepts. */
export const minimumPublicSharePasswordCharacters = 16
/** Longest password, in UTF-8 bytes, a public share accepts. */
export const maximumPublicSharePasswordBytes = 256

// Hub creates share IDs with randomUUID(), which returns lowercase version 4 UUIDs.
export const publicShareIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const publicShareSha256Pattern = /^[0-9a-f]{64}$/

function base64url(minimumBytes: number, maximumBytes: number) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .refine((value) => {
      const length = Buffer.from(value, "base64url").byteLength
      return length >= minimumBytes && length <= maximumBytes
    })
}

// Only Builds the private prototype service can serve are exported, so a mount is always that
// service's path for one Build, such as /previews/github/1/2/.
const mount = z.string().refine((value) => {
  const [, repositoryId = "", runId = ""] =
    /^\/previews\/github\/([^/]+)\/([^/]+)\/$/.exec(value) ?? []
  return privatePreviewAddress(repositoryId, runId)?.mount === value
})

// The entry is a start page inside the mount, accepted exactly as Hub normalizes start pages.
const entry = z
  .string()
  .refine((value) => value.startsWith("/") && normalizeStartPage(value) === value)

// Paths are relative to the Build's dist directory, such as index.html or assets/app.js.
const filePath = z
  .string()
  .refine(
    (value) =>
      Buffer.byteLength(value) <= maximumPublicSharePathBytes &&
      !value.includes("\\") &&
      value
        .split("/")
        .every(
          (segment) =>
            segment !== "" &&
            segment !== "." &&
            segment !== ".." &&
            !/[\p{Cc}\p{Cs}]/u.test(segment),
        ),
  )

export const publicShareManifestSchema = z
  .strictObject({
    version: z.literal(1),
    shareId: z.string().regex(publicShareIdPattern),
    mount,
    entry,
    files: z.record(
      filePath,
      z.strictObject({
        sha256: z.string().regex(publicShareSha256Pattern),
        size: z.number().int().min(0).max(maximumPublicShareFileBytes),
      }),
    ),
  })
  .refine(
    ({ files }) =>
      Object.keys(files).length <= maximumPublicShareFiles && Object.hasOwn(files, "index.html"),
    { message: "A manifest lists at most 2,000 files and includes index.html." },
  )

export const publicSharePasswordSchema = z.strictObject({
  algorithm: z.literal("scrypt"),
  // Bounded so one verification uses at most 32 MiB of memory.
  cost: z.union([z.literal(16384), z.literal(32768)]),
  blockSize: z.literal(8),
  parallelization: z.literal(1),
  salt: base64url(16, 64),
  hash: base64url(32, 32),
})

export const publicSharePolicySchema = z.strictObject({
  version: z.literal(1),
  shareId: z.string().regex(publicShareIdPattern),
  state: z.enum(["active", "revoked"]),
  expiresAt: z.iso.datetime(),
  password: publicSharePasswordSchema.nullable(),
  /**
   * Present only on a share without a password while Hub allows that. Without it, the reader
   * refuses a share that has no password.
   */
  passwordOptional: z.literal(true).optional(),
})

export type PublicShareManifest = z.infer<typeof publicShareManifestSchema>
export type PublicSharePolicy = z.infer<typeof publicSharePolicySchema>
export type PublicSharePassword = z.infer<typeof publicSharePasswordSchema>

export type PublicShareObjectReadResult =
  { status: "ok"; bytes: Buffer } | { status: "not-found" } | { status: "unavailable" }

/** Reads one export object by exact key. Objects larger than maximumBytes are unavailable. */
export type PublicShareObjectReader = (
  key: string,
  maximumBytes: number,
  signal: AbortSignal,
) => Promise<PublicShareObjectReadResult>

export type PublicShareState =
  | { status: "active"; manifest: PublicShareManifest; policy: PublicSharePolicy }
  | { status: "inactive" }
  | { status: "unavailable" }
