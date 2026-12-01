import { z } from "zod"

type Environment = Readonly<Record<string, string | undefined>>

export type PublicShareReaderSettings = {
  /** The generated origin first, then the optional custom domain's origin. */
  origins: string[]
  trustedProxyHops: number
  storage:
    | { provider: "filesystem"; directory: string }
    | {
        provider: "azure"
        accountUrl: string
        container: string
        managedIdentityClientId?: string
      }
}

// The reader's own settings, identity variables Azure sets for managed identities, and the Hub
// image's fixed settings.
const permittedSettings = new Set([
  "PUBLIC_SHARE_GENERATED_ORIGIN",
  "PUBLIC_SHARE_CUSTOM_ORIGIN",
  "PUBLIC_SHARE_TRUSTED_PROXY_HOPS",
  "PUBLIC_SHARE_STORAGE_PROVIDER",
  "PUBLIC_SHARE_STORAGE_DIRECTORY",
  "PUBLIC_SHARE_STORAGE_ACCOUNT",
  "PUBLIC_SHARE_STORAGE_CONTAINER",
  "AZURE_CLIENT_ID",
  "IDENTITY_ENDPOINT",
  "IDENTITY_HEADER",
  "MSI_ENDPOINT",
  "MSI_SECRET",
  "PORT",
  "HOST",
  // Set by the Hub image the reader runs from; it is a file path, not a credential.
  "REPLICA_LEARNING_CLI",
])
// The reader must never hold Hub settings, credentials or private storage coordinates. Any other
// setting in a Replica, Hub, provider or Azure family, or named like a credential, stops startup,
// so a new Hub secret is refused without updating a list. Unrelated system settings are ignored.
const forbiddenSetting =
  /^(?:PUBLIC_SHARE_|HUB_|REPLICA_|GITHUB_|ENTRA_|COPILOT_|AZURE_|ARTIFACT_STORAGE_|PRIVATE_PREVIEW_|DATABASE_|TEST_DATABASE_|LOCAL_|DOTENV_)|(?:^|_)(?:SECRETS?|TOKENS?|PASSWORDS?|PASSPHRASE|KEYS?|SALT|CONNECTION_STRING|CREDENTIALS?)(?:_|$)/

function readOrigin(name: string, value = "") {
  const parsed = URL.canParse(value) ? new URL(value) : null
  if (!parsed || parsed.protocol !== "https:" || parsed.origin !== value) {
    throw new Error(`${name} must be an exact HTTPS origin, such as https://share.example.net.`)
  }
  return value
}

/** Reads the public reader's own settings and refuses to start beside any Hub setting. */
export function readPublicShareReaderSettings(environment: Environment): PublicShareReaderSettings {
  const forbidden = Object.keys(environment)
    .filter(
      (name) =>
        environment[name] !== undefined &&
        !permittedSettings.has(name) &&
        forbiddenSetting.test(name),
    )
    .sort()
  if (forbidden.length) {
    throw new Error(
      `The public share reader accepts only its own settings; remove ${forbidden.join(", ")}.`,
    )
  }

  // Links keep working on the generated hostname after a custom domain is added.
  const origins = [
    readOrigin("PUBLIC_SHARE_GENERATED_ORIGIN", environment.PUBLIC_SHARE_GENERATED_ORIGIN),
  ]
  if (environment.PUBLIC_SHARE_CUSTOM_ORIGIN !== undefined) {
    const custom = readOrigin("PUBLIC_SHARE_CUSTOM_ORIGIN", environment.PUBLIC_SHARE_CUSTOM_ORIGIN)
    if (custom === origins[0]) {
      throw new Error("PUBLIC_SHARE_CUSTOM_ORIGIN must differ from PUBLIC_SHARE_GENERATED_ORIGIN.")
    }
    origins.push(custom)
  }

  const trustedProxyHops = Number(environment.PUBLIC_SHARE_TRUSTED_PROXY_HOPS)
  if (!Number.isInteger(trustedProxyHops) || trustedProxyHops < 1 || trustedProxyHops > 10) {
    throw new Error("PUBLIC_SHARE_TRUSTED_PROXY_HOPS must be an integer between 1 and 10.")
  }

  const provider = environment.PUBLIC_SHARE_STORAGE_PROVIDER
  const directory = environment.PUBLIC_SHARE_STORAGE_DIRECTORY
  const account = environment.PUBLIC_SHARE_STORAGE_ACCOUNT
  const container = environment.PUBLIC_SHARE_STORAGE_CONTAINER
  const clientId = environment.AZURE_CLIENT_ID
  if (provider === "filesystem") {
    if (account !== undefined || container !== undefined || clientId !== undefined) {
      throw new Error("Filesystem public share storage does not accept Azure settings.")
    }
    if (!directory?.startsWith("/") || directory.split("/").some((part) => part === "..")) {
      throw new Error("PUBLIC_SHARE_STORAGE_DIRECTORY must be an absolute directory.")
    }
    return { origins, trustedProxyHops, storage: { provider, directory } }
  }
  if (provider === "azure") {
    if (directory !== undefined) {
      throw new Error("Azure public share storage does not accept PUBLIC_SHARE_STORAGE_DIRECTORY.")
    }
    if (!account || !/^[a-z0-9]{3,24}$/.test(account)) {
      throw new Error("PUBLIC_SHARE_STORAGE_ACCOUNT must be a storage account name.")
    }
    if (!container || !/^(?!.*--)[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(container)) {
      throw new Error("PUBLIC_SHARE_STORAGE_CONTAINER must be a blob container name.")
    }
    if (clientId !== undefined && !z.uuid().safeParse(clientId).success) {
      throw new Error("AZURE_CLIENT_ID must be a managed identity client ID.")
    }
    return {
      origins,
      trustedProxyHops,
      storage: {
        provider,
        accountUrl: `https://${account}.blob.core.windows.net`,
        container,
        ...(clientId ? { managedIdentityClientId: clientId } : {}),
      },
    }
  }
  throw new Error("PUBLIC_SHARE_STORAGE_PROVIDER must be azure or filesystem.")
}
