export interface Step {
  id?: string
  name?: string
  uses?: string
  if?: string
  "continue-on-error"?: boolean
  run?: string
  env?: Record<string, string>
  with?: Record<string, string | number | boolean>
  "working-directory"?: string
}

export interface Job {
  outputs?: Record<string, string>
  name?: string
  "runs-on"?: string
  uses?: string
  needs?: string | string[]
  if?: string
  env?: Record<string, string>
  defaults?: { run?: { shell?: string; "working-directory"?: string } }
  environment?: string
  permissions?: Record<string, string>
  concurrency?: {
    group?: string
    "cancel-in-progress"?: boolean
  }
  services?: Record<string, { image?: string }>
  steps?: Step[]
  strategy?: {
    matrix: Record<string, (string | number | Record<string, string>)[]>
    "fail-fast"?: boolean
  }
}

export interface Workflow {
  name?: string
  on?: {
    pull_request?: null | Record<string, unknown>
    push?: Record<string, unknown>
    workflow_dispatch?: null | Record<string, unknown>
    release?: Record<string, unknown>
    workflow_run?: { workflows?: string[]; types?: string[] }
  }
  permissions?: Record<string, string>
  concurrency?: {
    group?: string
    "cancel-in-progress"?: boolean
  }
  jobs: Record<string, Job>
}
