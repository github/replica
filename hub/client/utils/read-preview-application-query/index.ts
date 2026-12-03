export function readPreviewApplicationQuery(search: string) {
  return search
    .slice(1)
    .split("&")
    .filter((part) => {
      const key = new URLSearchParams(part).keys().next().value
      return key !== "rc" && !key?.startsWith("rc.")
    })
    .join("&")
}
