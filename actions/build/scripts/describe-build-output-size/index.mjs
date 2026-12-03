import { formatBytes } from "../format-bytes/index.mjs"

function largest(entries, count) {
  return [...entries]
    .sort((left, right) => right[1] - left[1] || (left[0] < right[0] ? -1 : 1))
    .slice(0, count)
    .map(([name, bytes]) => `  ${formatBytes(bytes).padStart(10)}  ${name}`)
}

/** Explains an oversized build output with its largest files, folders, and likely causes. */
export function describeBuildOutputSize({ files, totalBytes, maxTotalBytes, outputDirectory }) {
  const folders = new Map()
  let sourceMapBytes = 0
  for (const file of files) {
    if (file.path.endsWith(".map")) sourceMapBytes += file.bytes
    const parts = file.path.split("/").slice(0, -1)
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const folder = `${parts.slice(0, depth).join("/")}/`
      folders.set(folder, (folders.get(folder) ?? 0) + file.bytes)
    }
  }

  const lines = [
    `Build output in "${outputDirectory}" is ${formatBytes(totalBytes)}, more than the ${formatBytes(maxTotalBytes)} Hub accepts.`,
    "Largest files:",
    ...largest(
      files.map((file) => [file.path, file.bytes]),
      10,
    ),
  ]
  if (folders.size > 0) lines.push("Largest folders:", ...largest(folders, 5))
  lines.push("To reduce it:")
  if (sourceMapBytes > 0) {
    lines.push(
      `  - Turn off source maps (*.map, ${formatBytes(sourceMapBytes)}) for prototype builds.`,
    )
  }
  lines.push(
    "  - Compress or resize large images and video, or load them from another host.",
    `  - Check that "${outputDirectory}" contains only the built app, not dependencies or source files.`,
    // Repeated last so log views that keep only the end still show the sizes.
    `Remove at least ${formatBytes(totalBytes - maxTotalBytes)} to fit the ${formatBytes(maxTotalBytes)} limit; the output is ${formatBytes(totalBytes)}.`,
  )
  return lines.join("\n")
}
