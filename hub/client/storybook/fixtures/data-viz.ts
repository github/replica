// Invented sample data for the github/prototype repository. Not real usage.

export const weeks = ["Oct 6", "Oct 13", "Oct 20", "Oct 27", "Nov 3", "Nov 10", "Nov 17", "Nov 24"]

export const buildOutcomes = {
  categories: weeks,
  series: [
    { name: "Succeeded", hue: "green", values: [38, 41, 35, 44, 47, 52, 49, 55] },
    { name: "Failed", hue: "red", values: [9, 7, 11, 6, 5, 4, 6, 3] },
    { name: "Cancelled", hue: "gray", values: [3, 2, 4, 2, 3, 1, 2, 2] },
  ],
} as const

export const medianBuildMinutes = {
  categories: weeks,
  series: [{ name: "Median build time", values: [6.8, 6.4, 7.1, 5.9, 5.2, 4.8, 4.9, 4.4] }],
  threshold: { label: "Target", value: 5 },
} as const

export const buildMinutesByEnvironment = {
  categories: weeks,
  series: [
    { name: "Preview", values: [6.8, 6.4, 7.1, 5.9, 5.2, 4.8, 4.9, 4.4] },
    { name: "Production", values: [8.2, 8.0, 8.6, 7.9, 7.1, null, 6.6, 6.2] },
    { name: "Storybook", values: [3.1, 3.3, 3.0, 3.4, 3.2, 2.9, 3.0, 2.8] },
  ],
} as const

export const buildTriggers = [
  { label: "Push", value: 182 },
  { label: "Pull request", value: 96 },
  { label: "Manual", value: 41 },
  { label: "Scheduled", value: 18 },
] as const

export const prototypeNames = [
  "Checkout flow",
  "Onboarding tour",
  "Settings redesign",
  "Search filters",
  "Billing page",
]

export const reviewsByPrototype = {
  categories: prototypeNames,
  series: [
    { name: "Comments", values: [42, 28, 35, 17, 22] },
    { name: "Approvals", values: [6, 4, 7, 2, 3] },
  ],
} as const

export const sharesByPrototype = {
  categories: prototypeNames,
  series: [{ name: "Share link views", values: [312, 188, 241, 96, 140] }],
} as const

export const activeReviewers = {
  categories: weeks,
  series: [
    { name: "Reviewers", values: [8, 9, 11, 10, 13, 14, 12, 15] },
    { name: "Commenters", values: [14, 15, 18, 17, 21, 24, 22, 26] },
  ],
} as const

export const weeklyBuilds = [50, 50, 50, 52, 55, 57, 57, 60]
export const weeklySuccessRate = [0.76, 0.82, 0.7, 0.85, 0.85, 0.91, 0.86, 0.92]
export const weeklyReviews = [21, 24, 30, 26, 33, 38, 35, 41]

export const topPrototypes = [
  { name: "Checkout flow", owner: "mona", views: 312, comments: 42, status: "In review" },
  { name: "Settings redesign", owner: "octocat", views: 241, comments: 35, status: "Approved" },
  { name: "Onboarding tour", owner: "mona", views: 188, comments: 28, status: "In review" },
  { name: "Billing page", owner: "octocat", views: 140, comments: 22, status: "Draft" },
] as const

export const launchChecklist = [
  { label: "Screens reviewed", value: 18, max: 24, target: 24 },
  { label: "Accessibility issues fixed", value: 31, max: 34, target: 34 },
  { label: "Copy approved", value: 9, max: 12, target: 10 },
] as const

export const buildMinutesStacked = {
  categories: weeks,
  series: [
    { name: "Preview", values: [212, 228, 240, 236, 251, 262, 270, 284] },
    { name: "Production", values: [96, 102, 99, 110, 108, 115, 112, 120] },
    { name: "Storybook", values: [41, 44, 40, 47, 45, 49, 52, 50] },
  ],
} as const

export const queueMinutes = {
  categories: weeks,
  series: [{ name: "Median queue time", values: [3.2, 2.9, 4.1, 2.6, 2.2, 1.9, 2.4, 1.7] }],
} as const

export const reviewsByPrototypeLong = {
  categories: [
    "Checkout flow, guest path",
    "Onboarding tour",
    "Settings redesign",
    "Search filters with saved views",
    "Billing page",
    "Notification preferences",
  ],
  series: [{ name: "Comments", values: [42, 28, 35, 17, 22, 9] }],
} as const
