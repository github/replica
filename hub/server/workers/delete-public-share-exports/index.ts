import { deletePublicShareExportFiles } from "../../domains/public-sharing/delete-public-share-export-files/index.ts"
import { createPublicShareExportDependencies } from "../create-public-share-export-dependencies/index.ts"

export async function deletePublicShareExportsJob() {
  const dependencies = await createPublicShareExportDependencies()
  if (dependencies) await deletePublicShareExportFiles(dependencies)
}
