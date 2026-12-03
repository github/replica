import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types.ts"

export interface ReadBuildPreviewFileInput {
  acceptsHtml: boolean
  buildId: string
  distOnly?: boolean
  ifNoneMatch?: string
  reportMount?: boolean
  requestPath: string
}

export interface ReadBuildPreviewFileDependencies {
  storage: ArtifactStorage
  reserveBytes?(byteLength: number): (() => void) | null
  findArtifact(
    buildId: string,
    path: string,
  ): Promise<{ storageKey: string; byteLength: number } | null>
}

export type BuildPreviewFileResult =
  | { status: "not-found" }
  | { status: "unavailable" }
  | { status: "not-modified"; contentType: string; etag: string }
  | {
      status: "ok"
      bytes: Uint8Array
      contentType: string
      /** Set for files served unchanged; injected HTML is tagged from its bytes by the caller. */
      etag?: string
      html: boolean
    }
