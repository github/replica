import { dirname, join } from "node:path"

import { canonicalJson } from "../../../installer/canonical-json/index.ts"
import { readPrivateFile } from "../../../installer/private-files/index.ts"
import type { DeploymentConfig } from "../../../installer/types.ts"
import { installationWorkspace } from "../../../installer/workspace/index.ts"
import { operatorIdentity } from "../../install/operator/index.ts"
import { sharedInputs } from "../../install/shared-inputs/index.ts"
import { sharedBase } from "../../install/shared-inputs/base/index.ts"
import type { AzureInstallation, SharedRecord } from "../../install/types.ts"

// After post-setup applies new settings, other operators must load them rather than the previous inputs.
export async function sharePostSetupInputs(
  context: Pick<AzureInstallation, "azure">,
  {
    path,
    config,
    loaded,
  }: {
    path: string
    config: DeploymentConfig
    loaded?: { record: SharedRecord; etag: string }
  },
): Promise<string> {
  const workspace = installationWorkspace(config, dirname(path))
  const content = await readPrivateFile(join(workspace, "installation.tfvars.json"))
  if (content === undefined) throw new Error("Post-setup finished without saved inputs to share.")
  if (loaded && canonicalJson(JSON.parse(content)) === canonicalJson(loaded.record.terraformInputs))
    return "Shared inputs are unchanged."
  const { record, etag } = await sharedInputs(context, {
    name: config.name,
    subscriptionId: config.azure.subscriptionId,
  }).publish(
    {
      config,
      terraformInputs: JSON.parse(content) as Record<string, unknown>,
      updatedBy: await operatorIdentity(context),
    },
    loaded,
  )
  await sharedBase(workspace).write(etag, record.revision)
  return `Shared inputs updated to revision ${record.revision}.`
}
