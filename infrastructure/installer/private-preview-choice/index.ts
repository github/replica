import { isRepositoryId, readerHostname } from "../config/index.ts"
import type { PrivatePreviewChoice, WizardUI } from "../types.ts"

const readerOptions = [
  {
    label: "Off: no reader ingress or Hub playback (default). An existing reader stays disabled.",
    value: "off",
  },
  { label: "On: run the shared reader and let Hub open private Builds", value: "on" },
  {
    label: "Remove: delete the reader app and its grants. Published Builds are kept.",
    value: "removed",
  },
] as const

async function ask<T>(
  ui: WizardUI,
  message: string,
  initial: string,
  parse: (value: string) => T | undefined,
  problem: string,
): Promise<T> {
  let value = initial
  while (true) {
    value = (await ui.text(message, value)).trim()
    const parsed = parse(value)
    if (parsed !== undefined) return parsed
    ui.notice?.("error", problem)
  }
}

export async function askPrivatePreview(
  ui: WizardUI,
  saved: PrivatePreviewChoice | undefined,
  { firstInstall = false }: { firstInstall?: boolean } = {},
): Promise<PrivatePreviewChoice> {
  const current = saved?.reader ?? "off"
  // The reader needs Hub's sign-in settings, which exist only after the first release.
  if (firstInstall)
    ui.status(
      "The private prototype service reader stays off on a new installation. After configuring sign-in with npm run setup:post, run Update to turn it on.",
    )
  const reader = firstInstall
    ? "off"
    : ((await ui.select(
        "Private prototype service. Off is the default; turning it on exposes a reader that serves private Builds to signed-in users.",
        [...readerOptions].sort(
          (left, right) => Number(right.value === current) - Number(left.value === current),
        ),
      )) as PrivatePreviewChoice["reader"])
  if (!readerOptions.some(({ value }) => value === reader))
    throw new Error("Choose a supported private preview setting.")
  if (reader === "removed")
    return { reader, inline: false, publishing: false, writerRepositoryIds: [] }
  let inline = false
  let hostname: string | undefined
  if (reader === "on") {
    inline =
      (await ui.select("Play private Builds inline on the Build page?", [
        ...(saved?.inline
          ? [
              { label: "Inline and new tab", value: "on" },
              { label: "New tab only", value: "off" },
            ]
          : [
              { label: "New tab only", value: "off" },
              { label: "Inline and new tab", value: "on" },
            ]),
      ])) === "on"
    hostname =
      (await ask(
        ui,
        "Reader hostname under Hub's hostname, such as preview.replica.example.com. Leave blank to use the generated Container Apps hostname when Hub also uses one.",
        saved?.hostname ?? "",
        (value) =>
          !value ? null : value.length <= 253 && readerHostname.test(value) ? value : undefined,
        "Enter one lowercase hostname without a scheme, path, port, or wildcard.",
      )) ?? undefined
  }
  const publishingOptions = [
    { label: "Off: do not publish Builds (default)", value: "off" },
    {
      label: "On: publish new proto/* Builds from repositories a Hub administrator turns on",
      value: "on",
    },
  ]
  const publishing =
    (await ui.select(
      "Publish Builds to the private prototype service? Hub administrators then choose repositories in Hub Settings, under Prototype publishing.",
      saved?.publishing ? [...publishingOptions].reverse() : publishingOptions,
    )) === "on"
  const writerRepositoryIds = publishing
    ? await ask(
        ui,
        "Optional: numeric GitHub repository IDs that start switched on, separated by commas. Administrators can change them in Hub. Leave blank to start with every repository off.",
        saved?.writerRepositoryIds.join(",") ?? "",
        (value) => {
          const ids = value ? value.split(",").map((id) => id.trim()) : []
          return ids.every(isRepositoryId) && new Set(ids).size === ids.length ? ids : undefined
        },
        "Enter distinct numeric repository IDs separated by commas, or leave blank.",
      )
    : []
  return { reader, inline, ...(hostname ? { hostname } : {}), publishing, writerRepositoryIds }
}
