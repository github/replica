import type { z } from "zod"

import { publicShareStorageKey } from "../public-share-storage-key/index.ts"
import {
  maximumPublicShareManifestBytes,
  maximumPublicSharePolicyBytes,
  publicShareManifestSchema,
  publicSharePolicySchema,
  type PublicShareManifest,
  type PublicShareObjectReader,
  type PublicSharePolicy,
  type PublicShareState,
} from "../types.ts"

type Loaded<T> = { status: "ok"; value: T } | { status: "not-found" } | { status: "unavailable" }

interface StateReaderOptions {
  readObject: PublicShareObjectReader
  /** How long a replica may keep a policy before reading it again. This bounds revocation delay. */
  policyCacheMilliseconds?: number
  /** Shared in-memory allowance for storage reads; a full allowance makes the share unavailable. */
  reserve?: (byteLength: number) => (() => void) | null
  now?: () => number
}

const storageTimeout = 5_000
const maximumCachedPolicies = 10_000
// Manifests never change after activation, so a small cache avoids rereading large indexes.
const maximumCachedManifests = 16
const maximumCachedManifestBytes = 16 * 1024 * 1024

/** Reads a share's policy and manifest, caching the policy briefly and the manifest until evicted. */
export function createPublicShareStateReader({
  readObject,
  policyCacheMilliseconds = 5_000,
  reserve = () => () => {},
  now = Date.now,
}: StateReaderOptions) {
  const policies = new Map<string, { cachedUntil: number; policy: PublicSharePolicy }>()
  const manifests = new Map<string, { byteLength: number; manifest: PublicShareManifest }>()
  let cachedManifestBytes = 0
  const pending = new Map<string, Promise<Loaded<unknown>>>()

  async function readJson<T>(
    shareId: string,
    kind: "manifest" | "policy",
    maximumBytes: number,
    schema: z.ZodType<T>,
  ): Promise<Loaded<{ byteLength: number; value: T }>> {
    const key = publicShareStorageKey(shareId, { kind })
    if (!key) return { status: "not-found" }
    // Parsing needs about as much memory again as the bytes, so reserve both.
    const release = reserve(maximumBytes * 2)
    if (!release) return { status: "unavailable" }
    try {
      const stored = await readObject(key, maximumBytes, AbortSignal.timeout(storageTimeout)).catch(
        () => ({ status: "unavailable" }) as const,
      )
      if (stored.status !== "ok") return stored
      let parsed: unknown
      try {
        parsed = JSON.parse(stored.bytes.toString("utf8"))
      } catch {
        return { status: "unavailable" }
      }
      const result = schema.safeParse(parsed)
      if (!result.success) return { status: "unavailable" }
      return { status: "ok", value: { byteLength: stored.bytes.byteLength, value: result.data } }
    } finally {
      release()
    }
  }

  // Concurrent requests for one share wait for the same storage read.
  function once<T>(key: string, load: () => Promise<Loaded<T>>): Promise<Loaded<T>> {
    const existing = pending.get(key) as Promise<Loaded<T>> | undefined
    if (existing) return existing
    const started = load().finally(() => pending.delete(key))
    pending.set(key, started)
    return started
  }

  async function readPolicy(shareId: string): Promise<Loaded<PublicSharePolicy>> {
    const cached = policies.get(shareId)
    if (cached && cached.cachedUntil > now()) return { status: "ok", value: cached.policy }
    return once(`policy:${shareId}`, async () => {
      // Freshness starts before the read, so a slow read cannot extend a revoked policy's life.
      const cachedUntil = now() + policyCacheMilliseconds
      const loaded = await readJson(
        shareId,
        "policy",
        maximumPublicSharePolicyBytes,
        publicSharePolicySchema,
      )
      if (loaded.status !== "ok") return loaded
      const policy = loaded.value.value
      if (policy.shareId !== shareId) return { status: "unavailable" }
      policies.delete(shareId)
      if (policies.size >= maximumCachedPolicies) policies.delete(policies.keys().next().value!)
      policies.set(shareId, { cachedUntil, policy })
      return { status: "ok", value: policy }
    })
  }

  async function readManifest(shareId: string): Promise<Loaded<PublicShareManifest>> {
    const cached = manifests.get(shareId)
    if (cached) {
      manifests.delete(shareId)
      manifests.set(shareId, cached)
      return { status: "ok", value: cached.manifest }
    }
    return once(`manifest:${shareId}`, async () => {
      const loaded = await readJson(
        shareId,
        "manifest",
        maximumPublicShareManifestBytes,
        publicShareManifestSchema,
      )
      if (loaded.status !== "ok") return loaded
      const { byteLength, value: manifest } = loaded.value
      if (manifest.shareId !== shareId) return { status: "unavailable" }
      while (
        manifests.size &&
        (manifests.size >= maximumCachedManifests ||
          cachedManifestBytes + byteLength > maximumCachedManifestBytes)
      ) {
        const [oldest, entry] = manifests.entries().next().value!
        manifests.delete(oldest)
        cachedManifestBytes -= entry.byteLength
      }
      if (byteLength <= maximumCachedManifestBytes) {
        manifests.set(shareId, { byteLength, manifest })
        cachedManifestBytes += byteLength
      }
      return { status: "ok", value: manifest }
    })
  }

  function isActive(policy: PublicSharePolicy) {
    return policy.state === "active" && Date.parse(policy.expiresAt) > now()
  }

  return async function readPublicShare(shareId: string): Promise<PublicShareState> {
    const policy = await readPolicy(shareId)
    if (policy.status === "not-found") return { status: "inactive" }
    if (policy.status !== "ok") return { status: "unavailable" }
    if (!isActive(policy.value)) return { status: "inactive" }
    // Hub writes the manifest before activating the policy, so a missing one is a broken export.
    const manifest = await readManifest(shareId)
    if (manifest.status !== "ok") return { status: "unavailable" }
    // The link can be revoked or expire while the manifest loads; this reuses a still-fresh policy.
    const current = await readPolicy(shareId)
    if (current.status === "not-found") return { status: "inactive" }
    if (current.status !== "ok") return { status: "unavailable" }
    if (!isActive(current.value)) return { status: "inactive" }
    return { status: "active", manifest: manifest.value, policy: current.value }
  }
}
