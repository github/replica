import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { PublicShareExportStorage } from "../../../integrations/azure-blob/create-public-share-export-storage/types.ts"
import type { findPublicShareExport } from "../../../repositories/public-sharing/find-public-share-export/index.ts"
import { normalizeStartPage } from "../../../utils/normalize-start-page/index.ts"
import { runInBatches } from "../../../utils/run-in-batches/index.ts"
import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types.ts"
import { publicShareStorageKey } from "../../public-share-export/public-share-storage-key/index.ts"
import {
  maximumPublicShareFileBytes,
  maximumPublicShareManifestBytes,
  publicShareManifestSchema,
} from "../../public-share-export/types.ts"
import { PublicShareExportError } from "../errors.ts"
import { isPublicShareEligible } from "../is-public-share-eligible/index.ts"
import { readPublicShareSource } from "../read-public-share-source/index.ts"

type PublicShareExportLink = NonNullable<Awaited<ReturnType<typeof findPublicShareExport>>>

const batchSize = 4

async function createOnce(
  storage: PublicShareExportStorage,
  key: string,
  bytes: Buffer,
  contentType: string,
  maximumBytes: number,
) {
  const created = await storage.create(key, bytes, contentType)
  if (created.status === "ok") return
  if (created.status !== "already-exists")
    throw new PublicShareExportError("destination-unavailable")
  // A retry finds its own earlier write; anything else at this key is a conflict.
  const existing = await storage.read(key, maximumBytes)
  if (existing.status !== "ok") throw new PublicShareExportError("destination-unavailable")
  if (!existing.bytes.equals(bytes)) throw new PublicShareExportError("destination-conflict")
}

/**
 * Copies one share's served files, then its manifest. Every write is create-only, so a retry
 * finishes an interrupted copy and never replaces a different object. The private prototype
 * service must still serve the Build, which proves that its mount is correct.
 */
export async function copyPublicShareFiles(
  database: PrismaClient,
  artifacts: ArtifactStorage,
  storage: PublicShareExportStorage,
  link: PublicShareExportLink,
) {
  const { build } = link
  const address = await isPublicShareEligible(database, {
    id: build.id,
    githubWorkflowRunId: build.githubWorkflowRunId,
    githubRepositoryId: build.prototype.repository.githubRepositoryId,
  })
  if (!address) throw new PublicShareExportError("ineligible-build")
  const files = await readPublicShareSource(artifacts, link)
  if (
    files.some(
      ({ path, bytes }) =>
        !path || path.includes("\\") || bytes.byteLength > maximumPublicShareFileBytes,
    )
  ) {
    throw new PublicShareExportError("invalid-package")
  }

  const unique = [...new Map(files.map((file) => [file.sha256, file])).values()]
  await runInBatches(unique, batchSize, async ({ sha256, bytes }) => {
    const key = publicShareStorageKey(link.publicId, { kind: "file", sha256 })
    if (!key) throw new PublicShareExportError("invalid-package")
    await createOnce(storage, key, bytes, "application/octet-stream", maximumPublicShareFileBytes)
  })

  const manifest = publicShareManifestSchema.safeParse({
    version: 1,
    shareId: link.publicId,
    mount: address.mount,
    entry: normalizeStartPage(build.prototype.startPage || "/") ?? "/",
    files: Object.fromEntries(
      files
        .sort((left, right) => (left.path < right.path ? -1 : 1))
        .map(({ path, sha256, bytes }) => [path, { sha256, size: bytes.byteLength }]),
    ),
  })
  const key = publicShareStorageKey(link.publicId, { kind: "manifest" })
  if (!manifest.success || !key) throw new PublicShareExportError("invalid-package")
  await createOnce(
    storage,
    key,
    Buffer.from(JSON.stringify(manifest.data)),
    "application/json",
    maximumPublicShareManifestBytes,
  )
}
