import { createHash } from "node:crypto"

import {
  maximumDistBytes,
  maximumDistFiles,
  maximumDistPackageBytes,
  maximumDistPathDepth,
  pngSignature,
  screenshotPathPattern,
} from "../constants.ts"
import { digestDistFileHashes } from "../digest-dist-file-hashes/index.ts"
import { BuildPackageError } from "../errors.ts"
import { readZipPackage } from "../read-zip-package/index.ts"
import type {
  BuildPackageFileHash,
  BuildPackageFileKind,
  ExtractedBuildPackageFile,
} from "../types.ts"
import { validateBuildTemplates } from "../validate-build-templates/index.ts"

function classify(path: string): BuildPackageFileKind {
  if (path.startsWith("dist/")) {
    if (path.split("/").length - 1 > maximumDistPathDepth) {
      throw new BuildPackageError(`${path} is nested too deeply.`)
    }
    return "dist"
  }
  if (path === "templates.json") return "manifest"
  // Packages from earlier action versions carried screenshots alongside the dist files.
  if (screenshotPathPattern.test(path)) return "screenshot"
  throw new BuildPackageError(`The package contains an unexpected file: ${path}.`)
}

function validateContent({ path, kind }: ExtractedBuildPackageFile, bytes: Buffer) {
  if (kind === "manifest") {
    let value: unknown
    try {
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    } catch {
      throw new BuildPackageError("templates.json must contain correctly formatted JSON.")
    }
    validateBuildTemplates(value)
  }
  if (kind === "screenshot" && !bytes.subarray(0, 8).equals(pngSignature)) {
    throw new BuildPackageError(`${path} is not a PNG image.`)
  }
}

/**
 * Validates a replica-build-v1 ZIP and returns its files and dist digest. Files are checked
 * and hashed one at a time, so memory grows with the largest file rather than the package.
 */
export function extractDistPackage(archive: Buffer) {
  const files: ExtractedBuildPackageFile[] = readZipPackage(archive, maximumDistPackageBytes).map(
    ({ path, size, read }) => ({ path, kind: classify(path), byteLength: size, read }),
  )
  const distFiles = files.filter((file) => file.kind === "dist")
  if (distFiles.length > maximumDistFiles) {
    throw new BuildPackageError(`The package contains more than ${maximumDistFiles} dist files.`)
  }
  if (distFiles.reduce((total, file) => total + file.byteLength, 0) > maximumDistBytes) {
    throw new BuildPackageError("The dist files exceed their size limit.")
  }
  if (!files.some((file) => file.path === "dist/index.html")) {
    throw new BuildPackageError("The package does not contain dist/index.html.")
  }
  const hashes: BuildPackageFileHash[] = []
  for (const file of files) {
    const bytes = file.read()
    validateContent(file, bytes)
    hashes.push({
      path: file.path,
      kind: file.kind,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    })
  }
  files.sort((left, right) => (left.path < right.path ? -1 : 1))
  return { files, distDigest: digestDistFileHashes(hashes) }
}
