import { isShareHostname } from "../config/index.ts"
import type { PublicShareChoice, WizardUI } from "../types.ts"

const readerOptions = [
  {
    label: "Off: no public links (default). Turning it off revokes every existing link.",
    value: "off",
  },
  { label: "On: run the public share reader and let Hub create public links", value: "on" },
  {
    label:
      "Remove: delete the reader app and its grants, and revoke every link. Export storage is kept.",
    value: "removed",
  },
] as const

const sharedSiteWarning =
  "Hub uses its generated Container Apps hostname. Browsers treat every azurecontainerapps.io hostname as one site, so shared prototypes, which anyone can publish, would be same-site with Hub. Hub's host-only cookies and exact-origin checks still apply. Accept this only for a non-production installation, such as Staging; production installations must give Hub a custom domain first."

const endsLinks =
  "Turning public sharing off or removing it revokes every existing public link permanently. Hub deletes their copies within 24 hours. Turning sharing on again allows only new links."

export async function askPublicShare(
  ui: WizardUI,
  saved: PublicShareChoice | undefined,
  {
    persisted,
    ...options
  }: {
    firstInstall?: boolean
    hubHost?: string
    // The installation's saved choice. `saved` may be an earlier answer from this run that was refused.
    persisted?: PublicShareChoice
  } = {},
): Promise<PublicShareChoice> {
  const choice = await chooseShare(ui, saved, options)
  if (persisted?.reader !== "on" || choice.reader === "on") return choice
  ui.notice?.("warning", endsLinks)
  // Declining keeps the installation's saved choice, so existing links keep working.
  return (await ui.confirm("Revoke every existing public link and turn public sharing off?"))
    ? choice
    : persisted
}

async function chooseShare(
  ui: WizardUI,
  saved: PublicShareChoice | undefined,
  { firstInstall = false, hubHost }: { firstInstall?: boolean; hubHost?: string },
): Promise<PublicShareChoice> {
  // Hub's hostname, which decides whether sharing is allowed, exists only after the first release.
  if (firstInstall) {
    ui.status(
      "Public sharing stays off on a new installation. After the first release, run Update to turn it on.",
    )
    return { reader: "off" }
  }
  const current = saved?.reader ?? "off"
  const reader = (await ui.select(
    "Public sharing. Off is the default; turning it on lets signed-in users give anyone a link to a Build.",
    [...readerOptions].sort(
      (left, right) => Number(right.value === current) - Number(left.value === current),
    ),
  )) as PublicShareChoice["reader"]
  if (!readerOptions.some(({ value }) => value === reader))
    throw new Error("Choose a supported public sharing setting.")
  if (reader === "removed") return { reader }
  if (reader === "off") return { reader, ...(saved?.hostname ? { hostname: saved.hostname } : {}) }
  let value = saved?.hostname ?? ""
  let hostname: string | undefined
  while (true) {
    value = (
      await ui.text(
        "Optional custom domain for public links, outside Hub's registered domain, such as share.example.net. Leave blank to use the reader's generated hostname.",
        value,
      )
    ).trim()
    if (!value || isShareHostname(value)) {
      hostname = value || undefined
      break
    }
    ui.notice?.(
      "error",
      "Enter one lowercase hostname outside azurecontainerapps.io, without a scheme, path, port, or wildcard.",
    )
  }
  const choice: PublicShareChoice = { reader, ...(hostname ? { hostname } : {}) }
  if (!hubHost?.endsWith(".azurecontainerapps.io")) return choice
  ui.notice?.("warning", sharedSiteWarning)
  const options = [
    { label: "Keep public sharing off until Hub has a custom domain", value: "off" },
    {
      label:
        "This is a non-production installation: accept the shared-site risk and turn sharing on",
      value: "accept",
    },
  ]
  if (saved?.allowSharedSite) options.reverse()
  const accept =
    (await ui.select(
      "Hub uses a generated hostname. How should public sharing continue?",
      options,
    )) === "accept"
  return accept
    ? { ...choice, allowSharedSite: true }
    : { reader: "off", ...(hostname ? { hostname } : {}) }
}
