export type BuildPackageFileKind = "dist" | "screenshot" | "manifest"

export interface BuildPackageFile {
  path: string
  kind: BuildPackageFileKind
  bytes: Buffer
}

export interface BuildPackageFileHash {
  path: string
  kind: BuildPackageFileKind
  sha256: string
}

/** A validated package file that is extracted again each time it is read. */
export interface ExtractedBuildPackageFile {
  path: string
  kind: BuildPackageFileKind
  byteLength: number
  read: () => Buffer
}
