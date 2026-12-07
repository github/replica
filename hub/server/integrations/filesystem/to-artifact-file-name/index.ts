/**
 * Maps a case-sensitive storage key to its filename. Linux keeps the key. Other
 * platforms may use case-insensitive volumes, so a mixed-case key becomes its
 * lowercase form plus a hexadecimal mask of its uppercase positions. Keys never
 * contain dots, so the result stays distinct from every other key.
 */
export function toArtifactFileName(key: string, platform: NodeJS.Platform = process.platform) {
  const lowercase = key.toLowerCase()
  if (platform === "linux" || lowercase === key) return key
  let uppercase = 0n
  for (let index = 0; index < key.length; index++) {
    if (key[index] !== lowercase[index]) uppercase |= 1n << BigInt(index)
  }
  return `${lowercase}.${uppercase.toString(16)}`
}
