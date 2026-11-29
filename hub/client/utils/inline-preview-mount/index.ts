const INLINE_SHELL_PATH =
  /^\/api\/private-preview\/inline\/([1-9]\d{0,18})\/([1-9]\d{0,18})\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

/** Returns the exact Build mount played by a Hub inline launch shell on this Hub origin. */
export function inlinePreviewMount(previewUrl: string | undefined): string | null {
  const url = previewUrl ? URL.parse(previewUrl) : null
  const match =
    url && url.origin === window.location.origin ? INLINE_SHELL_PATH.exec(url.pathname) : null
  return match ? `/previews/github/${match[1]}/${match[2]}/` : null
}
