import type { PublicShareManifest } from "../types.ts"

interface PublicShareFile {
  path: string
  sha256: string
  size: number
}

/**
 * Finds the exported file for a decoded path below the share's mount. Directory paths use their
 * index.html. A document navigation to a missing extensionless route falls back to the export's
 * index.html; a missing asset does not.
 */
export function resolvePublicShareFile(
  manifest: Pick<PublicShareManifest, "files">,
  relativePath: string,
  documentNavigation: boolean,
): PublicShareFile | null {
  const directory = relativePath === "" || relativePath.endsWith("/")
  const path = directory ? `${relativePath}index.html` : relativePath
  if (
    path.includes("\\") ||
    path
      .split("/")
      .some(
        (segment) =>
          segment === "" || segment === "." || segment === ".." || /[\p{Cc}\p{Cs}]/u.test(segment),
      )
  )
    return null
  const extensionless = !relativePath.replace(/\/$/, "").split("/").at(-1)?.includes(".")
  const candidates = [path]
  if (!directory && extensionless) candidates.push(`${path}/index.html`)
  if (documentNavigation && extensionless) candidates.push("index.html")
  for (const candidate of candidates) {
    if (Object.hasOwn(manifest.files, candidate)) {
      return { path: candidate, ...manifest.files[candidate]! }
    }
  }
  return null
}
