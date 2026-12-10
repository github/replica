import { resolve, dirname, join } from "node:path"
import { parseArgs, styleText } from "node:util"

import { installAzure } from "../azure/install/index.ts"
import { postSetupAzure } from "../azure/post/index.ts"
import { PostSetupExit } from "../azure/post/errors.ts"
import { azurePreflight } from "../azure/install/preflight/index.ts"
import { CommandExecutionError, runCommand } from "./command/index.ts"
import { retryReadOnly } from "./command/retry-read-only/index.ts"
import { withDefaultSignal } from "./command/default-signal/index.ts"
import { tailLines } from "./command/tail-lines/index.ts"
import { loadConfig } from "./config/index.ts"
import { createTerminalUI } from "./terminal/index.tsx"
import type { DeploymentConfig, InstallerUI, RunCommand } from "./types.ts"
import { runWizard } from "./wizard/index.ts"
import { openSession, type WizardSession } from "./session/index.ts"
import { startInstallerTelemetry } from "./telemetry/index.ts"
import { formatDeploymentSummary } from "./deployment-summary/index.ts"
import { selectInstallerEntry, validateInstallerEntry, type InstallerEntry } from "./entry/index.ts"
import { parseAzureId, configurationFields } from "./config/fields/index.ts"
import { consoleUI } from "./console-ui/index.ts"
import { pullSharedInputs } from "../azure/install/shared-inputs/pull/index.ts"
import { publishLocalInputs } from "../azure/install/shared-inputs/publish/index.ts"
import { chooseSharedInstallation } from "../azure/install/shared-inputs/discover/index.ts"
import { describeInstallation } from "../azure/install/status/index.ts"
import { sharePostSetupInputs } from "../azure/post/share/index.ts"
import { sharedInputs } from "../azure/install/shared-inputs/index.ts"
import type { SharedRecord } from "../azure/install/types.ts"

// Azure CLI calls scoped to one subscription, matching the installer's own command form.
const azureFor =
  (run: RunCommand, subscriptionId: string) =>
  (...args: string[]) =>
    run("az", [...args, "--subscription", subscriptionId, "--only-show-errors", "--output", "json"])

const { values } = parseArgs({
  options: {
    config: { type: "string" },
    post: { type: "boolean" },
    "configure-only": { type: "boolean" },
    "non-interactive": { type: "boolean" },
    "approve-deployment": { type: "boolean" },
    subscription: { type: "string" },
    installation: { type: "string" },
    status: { type: "boolean" },
    "publish-inputs": { type: "boolean" },
    "registry-image-build": { type: "boolean" },
    "no-fullscreen": { type: "boolean" },
    help: { type: "boolean" },
  },
})
if (values.help) {
  console.log(
    values.post
      ? "Usage: npm run setup:post -- [--config FILE] [--no-fullscreen]\nConfigure sign-in/setup access, configure GitHub App, or restart an existing saved Hub.\nInteractive only. Reuses the deployed image; never builds, bootstraps infrastructure, or runs database setup.\nSecret input uses private files, never command-line values. Configuration actions review a scoped Terraform plan; restart targets only the active serving revision."
      : "Usage: npm run setup:server -- [--config FILE] [--configure-only] [--no-fullscreen]\nStart by choosing Create, Update, Resume (when available), or Exit before local writes or Azure calls.\nConfig paths are relative to infrastructure/ when using the root shortcut.\nCreate keeps previous files and uses a fresh path; --config FILE uses that path only when unused.\nUpdate/Resume can select local configurations or explicit config-file paths.\nInteractive setup progress is saved in a private companion draft; restart to resume setup.\nCreate and Update ask for private prototype service settings, and Update asks for public sharing; they stay off unless you turn them on.\nAutomation: --config FILE --non-interactive --approve-deployment\nThe Hub image is built with Docker on this machine and pushed. --registry-image-build builds it in Azure with the installation's registry instead, uploading only the source; Azure must reach the configured npm proxy.\nApproval includes billable resources, role assignments, image publication, temporary provisioning cleanup, and a maintenance-window release.\nAutomation requires a clean source checkout and does not authorize removing state network restrictions; rerun interactively for separate consent.\nShared inputs: Update loads each installation's inputs from Azure. --subscription ID --installation NAME loads them into a missing --config file for automation.\n--status [--config FILE | --subscription ID --installation NAME] shows the last deployment, locks, and your access. Read-only.\n--config FILE --publish-inputs shares this machine's saved inputs once, after checking them against the running Hub.",
  )
} else {
  const abort = new AbortController()
  const execute = withDefaultSignal(runCommand, abort.signal)
  let path = resolve(values.config ?? resolve(import.meta.dirname, "../.local/installation.json"))
  let terminal: ReturnType<typeof createTerminalUI> | undefined
  let session: WizardSession | undefined
  let telemetry: Awaited<ReturnType<typeof startInstallerTelemetry>> | undefined
  let failure: unknown
  let interrupted = false
  let message: string | undefined
  const interrupt = () => abort.abort()
  // Retries are operational activity, not unresolved notices: the wizard's activity log when it is open, otherwise standard error.
  const retrying = (message: string) =>
    terminal ? terminal.status(message) : console.error(message)
  const reading = retryReadOnly(execute, { onRetry: retrying })
  process.once("SIGINT", interrupt)
  process.once("SIGTERM", interrupt)
  try {
    let existing: DeploymentConfig | undefined
    let entry: InstallerEntry | undefined
    let shared: { record: SharedRecord; etag: string } | undefined
    const target =
      values.subscription === undefined && values.installation === undefined
        ? undefined
        : {
            subscriptionId: parseAzureId(values.subscription),
            name: configurationFields.name.parse(values.installation),
          }
    const special = [values.status, values["publish-inputs"]].filter(Boolean).length
    if (
      special > 1 ||
      (special &&
        (values.post ||
          values["non-interactive"] ||
          values["configure-only"] ||
          values["approve-deployment"])) ||
      (values["publish-inputs"] && (!values.config || target)) ||
      (values.status && !!values.config === !!target) ||
      (target && !values.status && !values["non-interactive"])
    )
      throw new Error(
        "Use --status with either --config or --subscription and --installation; --publish-inputs with --config only; and --subscription with --installation only for --status or --non-interactive deployment.",
      )
    if (values.status) {
      const subject = target ?? (await loadConfig(path))
      const subscriptionId =
        "subscriptionId" in subject ? subject.subscriptionId : subject.azure.subscriptionId
      message = await describeInstallation(
        { azure: azureFor(reading, subscriptionId) },
        { name: subject.name, subscriptionId },
      )
    } else if (values["publish-inputs"]) {
      const config = await loadConfig(path)
      message = await publishLocalInputs(
        {
          azure: azureFor(reading, config.azure.subscriptionId),
          run: execute,
          env: {},
          ui: consoleUI(Boolean(process.stdin.isTTY && process.stdout.isTTY)),
        },
        path,
      )
    } else if (
      values.post &&
      (values["non-interactive"] || values["configure-only"] || values["approve-deployment"])
    )
      throw new Error(
        "Post-setup is interactive only and cannot be combined with deployment or configuration-only flags.",
      )
    if (special) {
      // Status and publishing finished above, without the wizard.
    } else if (values["non-interactive"]) {
      if (!values.config || !values["approve-deployment"] || values["configure-only"])
        throw new Error(
          "Non-interactive deployment requires --config, --approve-deployment, and an existing complete configuration.",
        )
      // A missing configuration is loaded from the installation's shared inputs below.
      if (!target) existing = await loadConfig(path)
    } else {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error(
          "Use a terminal for the wizard, or supply --non-interactive with explicit configuration and approval.",
        )
      }
      terminal = createTerminalUI(abort, {
        fullscreen: !values["no-fullscreen"],
        configureOnly: values["configure-only"],
        postSetup: values.post,
      })
      const directory = resolve(import.meta.dirname, "../.local")
      entry = await selectInstallerEntry(terminal, {
        directory,
        configPath: values.config,
        postSetup: values.post,
        async fromCloud(ui, configurations) {
          const chosen = await chooseSharedInstallation(reading, ui)
          if (!chosen) return undefined
          const known = configurations.find(
            ({ existing }) =>
              existing?.name === chosen.name &&
              existing.azure.subscriptionId === chosen.subscriptionId,
          )
          // A known configuration may have a draft or another writer; Update checks those, then loads the shared inputs.
          if (known) return known.path
          const file = join(
            directory,
            `installation-${chosen.name}-${chosen.subscriptionId.slice(0, 8)}.json`,
          )
          await pullSharedInputs(
            { azure: azureFor(reading, chosen.subscriptionId), ui },
            { path: file, target: chosen },
          )
          return file
        },
      })
      if (entry) {
        path = entry.path
        existing = entry.existing
        session = await openSession(path, { fresh: entry.action === "create" })
        await validateInstallerEntry(entry, session)
      } else message = "Setup exited. No local files or Azure resources were changed."
    }
    if (values["non-interactive"] || entry) {
      telemetry = await startInstallerTelemetry(path)
      const observed = retryReadOnly(telemetry.command(execute), { onRetry: retrying })
      const run: RunCommand = async (executable, args, options) => {
        try {
          return await observed(executable, args, options)
        } catch (error) {
          if (error instanceof CommandExecutionError && !error.aborted) {
            if (values.post) terminal?.recoveryNotice?.(error.message)
            else if (!options?.recoverable) terminal?.notice?.("error", error.message)
          }
          throw error
        }
      }
      if (values["non-interactive"]) {
        if (!existing && !target) throw new Error("An existing complete configuration is required.")
        const ui: InstallerUI = telemetry.observe({
          status: (value) => console.log(value),
          confirm: async () => true,
          wait: async (value) => {
            throw new Error(value)
          },
        })
        await ui.phase?.("checks")
        await azurePreflight(run, ui)
        existing = (
          await pullSharedInputs(
            { azure: azureFor(run, existing?.azure.subscriptionId ?? target!.subscriptionId), ui },
            { path, target },
          )
        ).config
        message = formatDeploymentSummary(
          await installAzure(existing, {
            directory: dirname(path),
            run,
            ui,
            signal: abort.signal,
            ...(values["registry-image-build"] && { imageBuild: "registry" as const }),
          }),
          path,
        )
      } else {
        if (!terminal || !entry) throw new Error("Select a setup action before continuing.")
        const ui = telemetry.observe(terminal)
        if ((entry.action === "update" || entry.action === "resume") && existing) {
          // Another operator may have deployed since this machine last ran, including while a draft waited to resume; load their inputs first.
          const pulled = await pullSharedInputs(
            { azure: azureFor(run, existing.azure.subscriptionId), ui },
            { path },
          )
          existing = pulled.config
          shared = pulled.shared
        }
        if (entry.postAction) {
          if (!existing) throw new Error("Post-setup requires an existing saved installation.")
          let unshared: unknown
          message = await postSetupAzure(
            { path, config: existing },
            {
              action: entry.postAction,
              run,
              ui,
              signal: abort.signal,
              async verifyShared() {
                const current = await sharedInputs(
                  { azure: azureFor(run, existing!.azure.subscriptionId) },
                  { name: existing!.name, subscriptionId: existing!.azure.subscriptionId },
                ).etag()
                if (current !== shared?.etag)
                  throw new Error(
                    "The shared inputs changed after post-setup loaded them; another operator may have deployed. No further changes were started. Restart post-setup to load the current inputs.",
                  )
              },
              // Restart applies no saved inputs, so only configuration changes are shared.
              ...(entry.postAction !== "restart" && {
                async share() {
                  try {
                    return await sharePostSetupInputs(
                      { azure: azureFor(run, existing!.azure.subscriptionId) },
                      { path, config: existing!, loaded: shared },
                    )
                  } catch (error) {
                    if (abort.signal.aborted) throw error
                    unshared = error
                    return "Shared inputs were not updated."
                  }
                },
              }),
            },
          )
          if (unshared)
            throw new Error(
              `Post-setup completed, but the shared inputs were not updated, so other operators would load the previous settings. ${unshared instanceof Error ? unshared.message : ""} Publish this machine's inputs with --publish-inputs after reviewing the difference.`,
              { cause: unshared },
            )
        } else {
          message = await runWizard({
            ui,
            run,
            path,
            directory: dirname(path),
            existing,
            configureOnly: values["configure-only"],
            session,
            entryAction: entry.action,
            signal: abort.signal,
            ...(values["registry-image-build"] && { imageBuild: "registry" as const }),
          })
        }
      }
    }
  } catch (error) {
    if (values.post && error instanceof PostSetupExit && !error.partialChanges) {
      message = error.message
    } else {
      failure = error
      interrupted =
        abort.signal.aborted &&
        abort.signal.reason instanceof DOMException &&
        abort.signal.reason.name === "AbortError"
      abort.abort()
    }
  } finally {
    try {
      await terminal?.close()
    } catch (error) {
      failure ??= error
      console.error("Terminal cleanup failed. Restore your terminal before retrying setup.")
    }
    try {
      await session?.close()
    } catch (error) {
      failure ??= error
      console.error(
        "Local session writer cleanup failed. Review the local writer record before retrying.",
      )
    }
    process.removeListener("SIGINT", interrupt)
    process.removeListener("SIGTERM", interrupt)
    try {
      await telemetry?.close(failure)
    } catch (error) {
      failure ??= error
      console.error(
        "Could not finish saving installer diagnostics. The local log may be incomplete.",
      )
    }
  }
  if (failure) {
    const failureMessage =
      failure instanceof SyntaxError
        ? "Setup received invalid JSON data. Review the failed operation locally before retrying; data was not printed."
        : failure instanceof Error
          ? failure.message
          : "Installation failed."
    console.error(styleText("red", `Error: ${failureMessage}`, { stream: process.stderr }))
    const notice = terminal?.summary()
    if (notice && notice !== failureMessage) console.error(notice)
    const details =
      failure instanceof CommandExecutionError && !failure.aborted ? failure.details() : undefined
    if (details) console.error(`Command details (last lines):\n${tailLines(details)}`)
    if (session?.draft || session?.problem)
      console.error(
        `Session preserved at ${session.path}. Restart setup to resume. Review retained cloud leases before retrying an interrupted deployment.`,
      )
    process.exitCode = interrupted ? 130 : 1
  } else {
    console.log(message)
  }
  if (telemetry) console.error(`Setup diagnostics: ${telemetry.path}`)
}
