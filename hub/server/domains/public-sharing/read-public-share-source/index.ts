import { createHash } from "node:crypto"

import type { findPublicShareExport } from "../../../repositories/public-sharing/find-public-share-export/index.ts"
import { runInBatches } from "../../../utils/run-in-batches/index.ts"
import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types.ts"
import { digestDistFiles } from "../../build-artifacts/digest-dist-files/index.ts"
import { privatePreviewManifestPath } from "../../private-preview/types.ts"
import { PublicShareExportError } from "../errors.ts"

type PublicShareExportLink = NonNullable<Awaited<ReturnType<typeof findPublicShareExport>>>

/** Reads the Build's stored package and checks it against the digest recorded at import. */
export async function readPublicShareSource(
  artifacts: ArtifactStorage,
  link: PublicShareExportLink,
) {
  const { build } = link
  const files = await runInBatches(
    build.artifacts,
    4,
    async ({ kind, path, storageKey, byteLength }) => {
      const source = await artifacts.read(storageKey)
      if (source.status === "not-found") throw new PublicShareExportError("source-missing")
      if (source.status !== "ok") {
        throw new PublicShareExportError(
          source.status === "unavailable" ? "source-unavailable" : "source-mismatch",
        )
      }
      if (source.bytes.byteLength !== byteLength)
        throw new PublicShareExportError("source-mismatch")
      return { kind, path, bytes: Buffer.from(source.bytes) }
    },
  )
  if (!build.distDigest || digestDistFiles(files) !== build.distDigest) {
    throw new PublicShareExportError("source-mismatch")
  }
  return files
    .filter(({ kind, path }) => kind === "dist" && path !== privatePreviewManifestPath)
    .map(({ path, bytes }) => ({
      path: path.slice("dist/".length),
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    }))
}
