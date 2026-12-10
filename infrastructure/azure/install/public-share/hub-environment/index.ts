import type { PublicShareChoice } from "../../../../installer/types.ts"
import {
  githubSignInConfigured,
  hubOrigin,
  type HubPreviewInputs,
} from "../../private-preview/hub-environment/index.ts"

// The wizard owns these Hub settings; manual values are replaced on every deployment.
export const ownedHubShareSettings = [
  "HUB_PUBLIC_SHARE_ENABLED",
  "HUB_PUBLIC_SHARE_ORIGIN",
  "HUB_PUBLIC_SHARE_STORAGE_ACCOUNT",
  "HUB_PUBLIC_SHARE_STORAGE_CONTAINER",
  "HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE",
] as const

export type HubShare =
  | {
      sharing: true
      // The custom origin once its certificate is bound and the reader is ready, otherwise the generated one.
      origin: string
      storageAccount: string
      storageContainer: string
      allowSharedSite: boolean
    }
  // Sharing is off, but Hub keeps the storage settings so it can revoke and delete copies.
  | { sharing: false; storageAccount: string; storageContainer: string }

export class PublicShareChoiceError extends Error {}

const generatedDomain = ".azurecontainerapps.io"

function rejectOwnedReferences(inputs: HubPreviewInputs, block: (reason: string) => never) {
  const referenced = ownedHubShareSettings.filter(
    (name) => name in (inputs.runtime_secret_references ?? {}),
  )
  if (referenced.length)
    block(
      `remove the Key Vault references for ${referenced.join(", ")} from the saved Hub inputs. The wizard sets those values.`,
    )
}

// Returns Hub's inputs with exactly the public sharing settings this run releases.
export function hubShareInputs<T extends HubPreviewInputs>(inputs: T, share?: HubShare): T {
  rejectOwnedReferences(inputs, (reason) => {
    throw new Error(`Public sharing blocked: ${reason} No changes were made.`)
  })
  const environment = Object.fromEntries(
    Object.entries(inputs.runtime_environment_variables ?? {}).filter(
      ([name]) => !(ownedHubShareSettings as readonly string[]).includes(name),
    ),
  )
  // Hub refuses storage settings without an explicit HUB_PUBLIC_SHARE_ENABLED, so it is always set.
  if (share)
    Object.assign(environment, {
      HUB_PUBLIC_SHARE_ENABLED: String(share.sharing),
      ...(share.sharing && { HUB_PUBLIC_SHARE_ORIGIN: share.origin }),
      HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: share.storageAccount,
      HUB_PUBLIC_SHARE_STORAGE_CONTAINER: share.storageContainer,
      ...(share.sharing && share.allowSharedSite && { HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE: "true" }),
    })
  const next: T = { ...inputs }
  if (Object.keys(environment).length || inputs.runtime_environment_variables)
    next.runtime_environment_variables = environment
  return next
}

export const isGeneratedHost = (host: string) => host.endsWith(generatedDomain)

/*
 * Hub checks the full Public Suffix List at startup. Without it, the last two labels are a
 * conservative stand-in: hosts whose last two labels differ are always different sites.
 */
export function mayBeSameSite(left: string, right: string): boolean {
  const site = (host: string) => host.split(".").slice(-2).join(".")
  return site(left) === site(right)
}

// Checks a choice against saved Hub inputs; setup runs it before saving the choice or any Azure change.
export function checkPublicShareChoice(
  choice: PublicShareChoice | undefined,
  inputs: HubPreviewInputs,
  previous?: PublicShareChoice,
): void {
  const block = (reason: string): never => {
    throw new PublicShareChoiceError(
      `Public sharing blocked: ${reason} Public sharing was not changed.`,
    )
  }
  rejectOwnedReferences(inputs, block)
  if (choice?.reader !== "on") return
  // The installation always configures Hub's artifact storage; sharing also needs GitHub sign-in.
  const origin = hubOrigin(inputs)
  if (!origin || !githubSignInConfigured(inputs))
    block(
      "turning on public sharing needs Hub's origin, HUB_APPLICATION_ORIGIN, and complete GitHub sign-in. Choose Off, run npm run setup:post to configure sign-in and the GitHub App, then run Update and choose On.",
    )
  const hubHost = new URL(origin!).hostname
  if (isGeneratedHost(hubHost) && !choice.allowSharedSite)
    block(
      `Hub uses its generated hostname ${hubHost}, which is the same site as every Container Apps hostname, including the share reader's. Give Hub a custom domain with npm run setup:post first. Only a non-production installation may accept the shared-site override instead.`,
    )
  if (!isGeneratedHost(hubHost) && choice.allowSharedSite)
    block(
      `the shared-site override applies only while Hub uses a generated hostname, and Hub uses ${hubHost}. Remove allowSharedSite from the saved choice.`,
    )
  if (choice.hostname && (choice.hostname === hubHost || mayBeSameSite(hubHost, choice.hostname)))
    block(
      `${choice.hostname} may be the same site as Hub's hostname ${hubHost}. Use a hostname under a different registered domain.`,
    )
  if (previous?.reader === "on" && previous.hostname && previous.hostname !== choice.hostname)
    block(
      `the reader uses ${previous.hostname}. Changing or removing its custom hostname while sharing is on is not supported. Choose Off first, run Update, then choose the new hostname.`,
    )
}
