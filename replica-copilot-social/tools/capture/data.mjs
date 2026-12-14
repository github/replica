// Sample data for the Pactora film screens, transcribed from the original 1x captures. Fictional names only.
export const screen = (followUps = 7) => ({
  app: "Pactora",
  icon: "heart",
  nav: [
    { label: "Follow-ups", icon: "checklist", count: followUps },
    { label: "Donors", icon: "people" },
    { label: "Gifts", icon: "credit-card" },
    { label: "Reports", icon: "graph" },
  ],
  page: {
    title: "Follow-ups",
    description: "Review overdue follow-ups first, then those due today.",
    action: "View donor",
  },
  banner: null,
  metrics: [
    { label: "Overdue", value: "3" },
    { label: "Due today", value: "4" },
  ],
  filters: [
    { label: "All follow-ups", count: 7 },
    { label: "Overdue", count: 3 },
    { label: "Due today", count: 4 },
  ],
  table: {
    columns: [
      { label: "Donor", kind: "person" },
      { label: "Last gift", kind: "money" },
      { label: "Due date", kind: "date" },
      { label: "Owner", kind: "person" },
      { label: "Status", kind: "status" },
    ],
    rows: [
      ["Mara Ellison", "$1,250", "Dec 10, 2026", "Nia Porter", "Overdue"],
      ["Evan Calder", "$500", "Dec 11, 2026", "Tessa Lin", "Overdue"],
      ["Leona Voss", "$2,000", "Dec 12, 2026", "Nia Porter", "Overdue"],
      ["Rafael Merritt", "$750", "Dec 13, 2026", "Jonah Reed", "Due today"],
      ["Graham Ellery", "$300", "Dec 13, 2026", "Tessa Lin", "Due today"],
      ["Owen Hale", "$1,000", "Dec 13, 2026", "Jonah Reed", "Due today"],
      ["Priya Desai", "$250", "Dec 13, 2026", "Nia Porter", "Due today"],
    ],
    statuses: { Overdue: "danger", "Due today": "attention" },
  },
  inspector: {
    title: "Mara Ellison",
    items: [
      { label: "Owner", value: "Nia Porter" },
      { label: "Status", value: "Overdue" },
      { label: "Due date", value: "Dec 10, 2026" },
      { label: "Last gift", value: "$1,250 on Nov 18, 2026" },
      { label: "Donor history", value: "Dec 2, 2026: Thank-you email sent. Nov 18, 2026: Gift receiv" },
    ],
    action: "View donor history",
  },
})
export const BRIEF =
  "Which donors need a follow-up today? A donor CRM. Name the app Pactora. Follow-ups tab first: overdue at the top, then due today, with a donor detail pane."
export const plan = {
  willBuild: [
    "Follow-ups tab with overdue follow-ups first, then due today",
    "Donor table with last gift, due date, owner and status",
    "Donor detail pane with owner, last gift and history",
    "Counts for overdue and due today",
  ],
  wontTouch: ["Reports", "Sign-in and permissions"],
  productPoints: [],
  suggestions: [
    {
      ask: "Should overdue follow-ups appear in a separate group or mixed with today's?",
      options: ["Show overdue first, then due today", "Group overdue and due today separately", "Mix by due date, oldest first"],
      pick: 0,
    },
    {
      ask: "Can staff mark follow-ups complete or reschedule them?",
      options: ["View-only in this prototype", "Allow complete and reschedule", "Allow completion only"],
      pick: 0,
    },
    {
      ask: "What measurable target defines success for finding today's follow-ups?",
      options: ["Find today's follow-ups in under 10 seconds", "Fewer missed follow-ups each week", "Validate timing with staff first"],
      pick: 2,
    },
  ],
  scopeClear: true,
}
export const REPLY1 =
  "Pactora's Follow-ups tab will show overdue follow-ups first, followed by those due today. The prototype is view-only. Validate the timing target with staff before setting a success metric."
export const REPLY2 =
  "The Follow-ups tab badge will show only the number of overdue follow-ups, not the total number of follow-ups."
