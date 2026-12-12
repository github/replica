// Invented sample data for the github/prototype repository. Not real usage.

import type { HubDataTableColumn, HubDataTableStatus } from "@/components/hub-data-table/types"

export type FlowStatus = "Succeeded" | "Failed" | "Running" | "Queued" | "Cancelled"

export interface FlowRun {
  id: string
  name: string
  owner: string
  trigger: string
  status: FlowStatus
  runs: number
  successRate: number | null
  medianMinutes: number | null
  lastRun: string
  steps: readonly { name: string; minutes: number; status: FlowStatus }[]
}

export const flowRuns: readonly FlowRun[] = [
  {
    id: "flow-preview",
    name: "Build preview",
    owner: "mona",
    trigger: "Pull request",
    status: "Succeeded",
    runs: 96,
    successRate: 0.94,
    medianMinutes: 4.4,
    lastRun: "Nov 24, 10:12",
    steps: [
      { name: "Install", minutes: 1.1, status: "Succeeded" },
      { name: "Build", minutes: 2.6, status: "Succeeded" },
      { name: "Upload preview", minutes: 0.7, status: "Succeeded" },
    ],
  },
  {
    id: "flow-production",
    name: "Deploy production",
    owner: "octocat",
    trigger: "Push",
    status: "Failed",
    runs: 41,
    successRate: 0.83,
    medianMinutes: 6.2,
    lastRun: "Nov 24, 09:40",
    steps: [
      { name: "Install", minutes: 1.2, status: "Succeeded" },
      { name: "Build", minutes: 3.4, status: "Succeeded" },
      { name: "Smoke test", minutes: 1.6, status: "Failed" },
    ],
  },
  {
    id: "flow-storybook",
    name: "Publish Storybook",
    owner: "mona",
    trigger: "Push",
    status: "Running",
    runs: 38,
    successRate: 0.97,
    medianMinutes: 2.8,
    lastRun: "Nov 24, 10:31",
    steps: [
      { name: "Install", minutes: 1.0, status: "Succeeded" },
      { name: "Build Storybook", minutes: 1.8, status: "Running" },
    ],
  },
  {
    id: "flow-screenshots",
    name: "Capture screenshots",
    owner: "octocat",
    trigger: "Scheduled",
    status: "Queued",
    runs: 18,
    successRate: 0.89,
    medianMinutes: 7.9,
    lastRun: "Nov 23, 22:00",
    steps: [{ name: "Capture", minutes: 7.9, status: "Queued" }],
  },
  {
    id: "flow-a11y",
    name: "Accessibility audit",
    owner: "mona",
    trigger: "Pull request",
    status: "Succeeded",
    runs: 96,
    successRate: 1,
    medianMinutes: 1.9,
    lastRun: "Nov 24, 10:14",
    steps: [{ name: "axe scan", minutes: 1.9, status: "Succeeded" }],
  },
  {
    id: "flow-cleanup",
    name: "Clean up previews",
    owner: "octocat",
    trigger: "Scheduled",
    status: "Cancelled",
    runs: 8,
    successRate: null,
    medianMinutes: null,
    lastRun: "Nov 22, 03:00",
    steps: [{ name: "Delete expired previews", minutes: 0, status: "Cancelled" }],
  },
  {
    id: "flow-lint",
    name: "Lint and typecheck",
    owner: "mona",
    trigger: "Pull request",
    status: "Succeeded",
    runs: 102,
    successRate: 0.91,
    medianMinutes: 2.2,
    lastRun: "Nov 24, 10:09",
    steps: [
      { name: "Lint", minutes: 0.9, status: "Succeeded" },
      { name: "Typecheck", minutes: 1.3, status: "Succeeded" },
    ],
  },
  {
    id: "flow-tests",
    name: "Unit tests",
    owner: "octocat",
    trigger: "Pull request",
    status: "Failed",
    runs: 102,
    successRate: 0.86,
    medianMinutes: 3.6,
    lastRun: "Nov 24, 10:10",
    steps: [
      { name: "Node tests", minutes: 1.4, status: "Succeeded" },
      { name: "Browser tests", minutes: 2.2, status: "Failed" },
    ],
  },
]

export type ErrorSeverity = "Critical" | "High" | "Medium" | "Low"

export interface FlowError {
  id: string
  code: string
  message: string
  flow: string
  severity: ErrorSeverity
  count: number
  lastSeen: string
}

export const flowErrors: readonly FlowError[] = [
  {
    id: "err-1",
    code: "E_SMOKE_TIMEOUT",
    message: "Smoke test timed out waiting for /checkout",
    flow: "Deploy production",
    severity: "Critical",
    count: 7,
    lastSeen: "Nov 24, 09:40",
  },
  {
    id: "err-2",
    code: "E_BROWSER_CRASH",
    message: "Chromium exited during the browser tests",
    flow: "Unit tests",
    severity: "High",
    count: 12,
    lastSeen: "Nov 24, 10:10",
  },
  {
    id: "err-3",
    code: "E_QUOTA",
    message: "Preview storage is above 90% of quota",
    flow: "Build preview",
    severity: "Medium",
    count: 3,
    lastSeen: "Nov 23, 18:22",
  },
  {
    id: "err-4",
    code: "E_FLAKY_SNAPSHOT",
    message: "Screenshot differs by 0.4% on Settings",
    flow: "Capture screenshots",
    severity: "Low",
    count: 21,
    lastSeen: "Nov 23, 22:04",
  },
  {
    id: "err-5",
    code: "E_LOCKFILE",
    message: "package-lock.json is out of sync with package.json",
    flow: "Lint and typecheck",
    severity: "High",
    count: 5,
    lastSeen: "Nov 24, 08:51",
  },
]

const FLOW_STATUS: Record<FlowStatus, HubDataTableStatus["variant"]> = {
  Succeeded: "success",
  Failed: "danger",
  Running: "accent",
  Queued: "attention",
  Cancelled: "secondary",
}

const SEVERITY: Record<ErrorSeverity, HubDataTableStatus["variant"]> = {
  Critical: "danger",
  High: "severe",
  Medium: "attention",
  Low: "secondary",
}

export const flowColumns: readonly HubDataTableColumn<FlowRun>[] = [
  { id: "name", header: "Flow", value: (row) => row.name, sortable: true, rowHeader: true },
  {
    id: "status",
    header: "Status",
    type: "status",
    value: (row) => row.status,
    status: (row) => ({ label: row.status, variant: FLOW_STATUS[row.status] }),
    sortable: true,
  },
  { id: "trigger", header: "Trigger", value: (row) => row.trigger },
  { id: "owner", header: "Owner", value: (row) => row.owner, sortable: true },
  { id: "runs", header: "Runs", type: "number", value: (row) => row.runs, sortable: true },
  {
    id: "successRate",
    header: "Success rate",
    type: "number",
    numberFormat: { style: "percent" },
    value: (row) => row.successRate,
    sortable: true,
  },
  {
    id: "medianMinutes",
    header: "Median time",
    type: "number",
    numberFormat: { style: "unit", unit: "minute", maximumFractionDigits: 1 },
    value: (row) => row.medianMinutes,
    sortable: true,
  },
  { id: "lastRun", header: "Last run", value: (row) => row.lastRun },
]

export const errorColumns: readonly HubDataTableColumn<FlowError>[] = [
  { id: "code", header: "Error", value: (row) => row.code, sortable: true, rowHeader: true },
  { id: "message", header: "Message", value: (row) => row.message, width: "minmax(16rem, 3fr)" },
  { id: "flow", header: "Flow", value: (row) => row.flow, sortable: true },
  {
    id: "severity",
    header: "Severity",
    type: "status",
    // Sorts by rank, so Critical comes before Low.
    value: (row) => ["Critical", "High", "Medium", "Low"].indexOf(row.severity),
    status: (row) => ({ label: row.severity, variant: SEVERITY[row.severity] }),
    sortable: true,
  },
  { id: "count", header: "Count", type: "number", value: (row) => row.count, sortable: true },
  { id: "lastSeen", header: "Last seen", value: (row) => row.lastSeen },
]
