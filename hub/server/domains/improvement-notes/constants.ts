export const workStatuses = ["open", "sent", "ready", "blocked"] as const
export const agentStatuses = ["ready", "blocked"] as const
export const noteStatuses = ["open", "sent", "ready", "resolved", "blocked"] as const
export const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export const loginPattern = /^[a-z0-9][a-z0-9_-]{0,38}$/i
export const bodyMaximumBytes = 10_000
export const agentBodyMaximumUnits = 2_000
