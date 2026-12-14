export interface PrivatePreviewChoice {
  // off keeps any existing reader disabled without ingress; removed deletes it and its grants.
  reader: "off" | "on" | "removed"
  inline: boolean
  hostname?: string
  // Publishes new prototype Builds; Hub administrators choose repositories in Hub Settings.
  publishing: boolean
  // Optional repositories that start switched on until an administrator changes them.
  writerRepositoryIds: string[]
}

export interface PublicShareChoice {
  // off keeps any existing reader disabled without ingress; removed deletes it and its grants.
  // Neither deletes the export storage or its data.
  reader: "off" | "on" | "removed"
  // Optional custom domain; links on the generated hostname keep working.
  hostname?: string
  // Non-production only: accept sharing while Hub uses a generated hostname.
  allowSharedSite?: true
}

export interface DeploymentConfig {
  version: 1
  cloud: "azure"
  name: string
  owner: string
  npmRegistry?: string
  privatePreview?: PrivatePreviewChoice
  publicShare?: PublicShareChoice
  azure: {
    subscriptionId: string
    tenantId: string
    location: string
    resourceGroup: string
  }
}

export type PostSetupAction = "sign-in" | "github" | "learning" | "restart"

export interface CommandOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  // Public step description only; never use arguments, output, or credentials.
  label?: string
  // The caller presents recoverable failures separately from persistent notices.
  recoverable?: boolean
  // Receives the cleaned error output of a command that succeeded, for tools that report results there.
  onStderr?(text: string): void
}

export type RunCommand = (
  executable: string,
  args: string[],
  options?: CommandOptions,
) => Promise<string>

export const wizardPhases = [
  "cloud",
  "checks",
  "configure",
  "review",
  "provision",
  "release",
  "verify",
] as const
export type WizardPhase = (typeof wizardPhases)[number]
export type NoticeLevel = "info" | "success" | "warning" | "error"

export interface FieldDefinition {
  id: string
  label: string
  help: string
  parse(value: unknown): string
  editingError?(value: string): string | undefined
  clearRejected?: boolean
}

export interface InstallerUI {
  status(message: string): void
  notice?(level: NoticeLevel, message: string): void
  recoveryNotice?(message?: string): void
  phase?(phase: WizardPhase): void | Promise<void>
  confirm(message: string): Promise<boolean>
  wait(message: string): Promise<void>
  select?(message: string, options: { label: string; value: string }[]): Promise<string>
  field?(definition: FieldDefinition, initialValue?: string): Promise<string>
  text?(message: string, initialValue?: string): Promise<string>
}

export interface WizardUI extends InstallerUI {
  welcome?(show: boolean): void
  complete?(): void
  cloud(): Promise<"azure">
  field?(definition: FieldDefinition, initialValue?: string): Promise<string>
  text(message: string, initialValue?: string): Promise<string>
  select(message: string, options: { label: string; value: string }[]): Promise<string>
}
