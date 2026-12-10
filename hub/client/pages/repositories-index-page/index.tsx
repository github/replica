import { Blankslate } from "@primer/react/experimental"
import { HubWorkspace } from "@features/hub-workspace"
import type { HubWorkspaceData } from "@features/hub-workspace/types"

export function RepositoriesIndexPage({ data }: { data: HubWorkspaceData }) {
  return (
    <HubWorkspace data={data}>
      <Blankslate spacious role="status" aria-live="polite">
        <Blankslate.Heading as="h2">No repositories available</Blankslate.Heading>
        <Blankslate.Description>
          {data.currentUser.provider === "local"
            ? "Run local Builds to discover your prototype repositories, then refresh this page."
            : "No repositories are available to this viewer."}
        </Blankslate.Description>
      </Blankslate>
    </HubWorkspace>
  )
}
