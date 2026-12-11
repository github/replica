export interface ScriptedSeatTask {
  title: string
  brief: string
  acceptanceCriteria: string[]
  guidance: string[]
}

export interface ScriptedEdit {
  find: string
  replace: string
}

export interface ScriptedSeatAdapter {
  readonly origin: "SCRIPTED"
  frameBrief(task: ScriptedSeatTask): Promise<{ acceptanceCriteria: string[]; rationale: string }>
  createBaseline(task: ScriptedSeatTask): Promise<{ html: string; rationale: string }>
  proposeChange(
    input: ScriptedSeatTask & {
      seat: "loom" | "echo"
      baselineHtml: string
      correction?: { violations: unknown[] }
    },
  ): Promise<{ edits: ScriptedEdit[]; rationale: string }>
}
