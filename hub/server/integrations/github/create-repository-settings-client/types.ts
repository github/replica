import type { RepositoryPermissionInput } from "../read-repository-permission/types.ts"

export interface RepositorySettingsClientInput {
  credentials: RepositoryPermissionInput["credentials"]
  githubRepositoryId: bigint
}

export interface RepositorySettingsPermissions {
  state: "available" | "missing" | "unknown"
  detail: string
  settingsUrl?: string
}
