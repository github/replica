import { z } from "zod"

/** Largest served file, matching the largest file a Build may contain. */
export const maximumPublicShareFileBytes = 100 * 1024 * 1024
export const maximumPublicShareManifestBytes = 2 * 1024 * 1024
export const maximumPublicSharePolicyBytes = 4 * 1024
export const maximumPublicShareFiles = 10_000
export const maximumPublicShareCookieLifetime = 30 * 24 * 60 * 60 * 1000
export const publicShareCookiePrefix = "__Secure-replica-share-"
export const openPublicShareProof = "open"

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

// A mount is the absolute path a Build was compiled for, such as /previews/github/1/2/.
const mountSegment = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/
const reservedMountRoots = new Set(["s", "health", "__replica-share"])
const mount = z
  .string()
  .max(512)
  .refine((value) => {
    if (!value.startsWith("/") || !value.endsWith("/") || value === "/") return false
    const segments = value.slice(1, -1).split("/")
    return (
      segments.every((segment) => mountSegment.test(segment)) &&
      !reservedMountRoots.has(segments[0]!)
    )
  })

// The entry is a start page inside the mount. Percent escapes are excluded so the reader never
// has to decide whether an encoded segment leaves the mount.
const entrySegment = /^[A-Za-z0-9_~!$&'()*+,;=:@-][A-Za-z0-9._~!$&'()*+,;=:@-]*$/
const entryPattern =
  /^\/([^?#]*)(\?[A-Za-z0-9._~!$&'()*+,;=:@/?-]*)?(#[A-Za-z0-9._~!$&'()*+,;=:@/?-]*)?$/
const entry = z
  .string()
  .max(1024)
  .refine((value) => {
    const path = entryPattern.exec(value)?.[1]
    if (path === undefined) return false
    return (
      !path ||
      path
        .replace(/\/$/, "")
        .split("/")
        .every((segment) => entrySegment.test(segment))
    )
  })

// Paths are relative to the Build's dist directory, such as index.html or assets/app.js.
const filePath = z
  .string()
  .refine(
    (value) =>
      Buffer.byteLength(value) <= 2048 &&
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
    { message: "A manifest lists at most 10,000 files and includes index.html." },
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
