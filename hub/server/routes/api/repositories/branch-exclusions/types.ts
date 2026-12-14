import type {
  BranchExclusionsProposal,
  BranchExclusionsReadResult,
} from "../../../../domains/repository-settings/types.ts"
import type { ProductViewer } from "../../product/types.ts"

export interface BranchExclusionsRouteDependencies {
  authorizeAdministration(viewer: ProductViewer, repositoryId: string): Promise<boolean>
  read(repositoryId: string): Promise<BranchExclusionsReadResult>
  propose(
    repositoryId: string,
    input: { prefixes: string[]; revision: string },
    authorize: () => Promise<void>,
    actorMembershipId: string,
  ): Promise<BranchExclusionsProposal>
}
