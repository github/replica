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
  now?: () => number
}

const storageTimeout = 5_000
const maximumCachedPolicies = 10_000
// Manifests never change after activation, so a small cache avoids rereading large indexes.
const maximumCachedManifests = 16

/** Reads a share's policy and manifest, caching the policy briefly and the manifest until evicted. */
export function createPublicShareStateReader({
  readObject,
  policyCacheMilliseconds = 5_000,
  now = Date.now,
}: StateReaderOptions) {
  const policies = new Map<string, { cachedUntil: number; policy: PublicSharePolicy }>()
  const manifests = new Map<string, PublicShareManifest>()
  const pending = new Map<string, Promise<Loaded<unknown>>>()

  async function readJson<T>(
    shareId: string,
    kind: "manifest" | "policy",
    maximumBytes: number,
    schema: z.ZodType<T>,
  ): Promise<Loaded<T>> {
    const key = publicShareStorageKey(shareId, { kind })
    if (!key) return { status: "not-found" }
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
    return { status: "ok", value: result.data }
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
      const loaded = await readJson(
        shareId,
        "policy",
        maximumPublicSharePolicyBytes,
        publicSharePolicySchema,
      )
      if (loaded.status !== "ok") return loaded
      if (loaded.value.shareId !== shareId) return { status: "unavailable" }
      policies.delete(shareId)
      if (policies.size >= maximumCachedPolicies) policies.delete(policies.keys().next().value!)
      policies.set(shareId, { cachedUntil: now() + policyCacheMilliseconds, policy: loaded.value })
      return loaded
    })
  }

  async function readManifest(shareId: string): Promise<Loaded<PublicShareManifest>> {
    const cached = manifests.get(shareId)
    if (cached) {
      manifests.delete(shareId)
      manifests.set(shareId, cached)
      return { status: "ok", value: cached }
    }
    return once(`manifest:${shareId}`, async () => {
      const loaded = await readJson(
        shareId,
        "manifest",
        maximumPublicShareManifestBytes,
        publicShareManifestSchema,
      )
      if (loaded.status !== "ok") return loaded
      if (loaded.value.shareId !== shareId) return { status: "unavailable" }
      if (manifests.size >= maximumCachedManifests) manifests.delete(manifests.keys().next().value!)
      manifests.set(shareId, loaded.value)
      return loaded
    })
  }

  return async function readPublicShare(shareId: string): Promise<PublicShareState> {
    const policy = await readPolicy(shareId)
    if (policy.status === "not-found") return { status: "inactive" }
    if (policy.status !== "ok") return { status: "unavailable" }
    if (policy.value.state !== "active" || Date.parse(policy.value.expiresAt) <= now()) {
      return { status: "inactive" }
    }
    // Hub writes the manifest before activating the policy, so a missing one is a broken export.
    const manifest = await readManifest(shareId)
    if (manifest.status !== "ok") return { status: "unavailable" }
    return { status: "active", manifest: manifest.value, policy: policy.value }
  }
}
