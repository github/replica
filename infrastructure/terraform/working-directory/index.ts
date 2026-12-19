import { join } from "node:path"
import { privateDirectory, privateFile } from "../../installer/private-files/index.ts"

export async function verifyTerraformWorkingDirectory(directory: string) {
  if (process.platform !== "win32") return
  // Terraform can write its recovery state beside the source, not under TF_DATA_DIR.
  if (!(await privateDirectory(directory, { create: false })))
    throw new Error(`The private Terraform module directory is missing: ${directory}`)
  await privateFile(join(directory, "errored.tfstate"))
}
