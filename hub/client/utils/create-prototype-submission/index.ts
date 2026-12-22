export type CopilotDestination = "session" | "project"

/** Builds the hosted launcher URL for a new Copilot app session or Project. */
export function createPrototypeSubmission({
  repositoryName,
  prompt,
  ...target
}: { repositoryName: string; prompt: string } & (
  | { destination?: "session"; branchName?: string }
  | { destination: "project"; projectName?: string }
)) {
  const appUrl =
    target.destination === "project"
      ? `ghapp://project/new?${new URLSearchParams({
          ...(target.projectName ? { name: target.projectName } : {}),
          repo: repositoryName,
          prompt,
        }).toString()}`
      : `ghapp://session/new?${new URLSearchParams({
          repo: repositoryName,
          ...(target.branchName ? { branch: target.branchName } : {}),
          prompt,
          mode: "autopilot",
        }).toString()}`
  const launcher = new URL("https://github.com/copilot/app/launch")
  launcher.searchParams.set("open", appUrl)
  return { prompt, url: launcher.toString() }
}
