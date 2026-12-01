import { publicShareIdPattern, publicShareSha256Pattern } from "../types.ts"

type PublicShareObject =
  { kind: "manifest" } | { kind: "policy" } | { kind: "file"; sha256: string }

/** Returns the export storage key for one share object, or null for an invalid share or digest. */
export function publicShareStorageKey(shareId: string, object: PublicShareObject): string | null {
  if (!publicShareIdPattern.test(shareId)) return null
  if (object.kind === "manifest") return `shares/${shareId}/manifest.json`
  if (object.kind === "policy") return `shares/${shareId}/policy.json`
  if (!publicShareSha256Pattern.test(object.sha256)) return null
  return `shares/${shareId}/files/${object.sha256}`
}
