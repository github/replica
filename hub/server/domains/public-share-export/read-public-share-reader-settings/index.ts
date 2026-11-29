import { z } from "zod"

type Environment = Readonly<Record<string, string | undefined>>

export type PublicShareReaderSettings = {
  origin: string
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

// The reader must never hold Hub credentials or private storage coordinates.
const forbiddenSetting =
  /^(?:HUB_|ARTIFACT_STORAGE_|AZURE_STORAGE_|DATABASE_URL$|TEST_DATABASE_URL$)/

/** Reads the public reader's own settings and refuses to start beside any Hub setting. */
export function readPublicShareReaderSettings(environment: Environment): PublicShareReaderSettings {
  const forbidden = Object.keys(environment)
    .filter((name) => environment[name] !== undefined && forbiddenSetting.test(name))
    .sort()
  if (forbidden.length) {
    throw new Error(
      `The public share reader must not receive Hub settings: ${forbidden.join(", ")}.`,
    )
  }

  const origin = environment.PUBLIC_SHARE_ORIGIN ?? ""
  const parsed = URL.canParse(origin) ? new URL(origin) : null
  if (!parsed || parsed.protocol !== "https:" || parsed.origin !== origin) {
    throw new Error(
      "PUBLIC_SHARE_ORIGIN must be an exact HTTPS origin, such as https://share.example.net.",
    )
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
    return { origin, trustedProxyHops, storage: { provider, directory } }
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
      origin,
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
