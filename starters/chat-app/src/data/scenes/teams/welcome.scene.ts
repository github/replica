import { defineScene } from "../model"

export default defineScene({
  platform: "teams",
  id: "welcome",
  title: "App card with a dialog",
  description:
    "A generic app posts a card. One button opens a dialog and another confirms with a toast.",
  provenance: "Original Acme example",
  approximations: [
    "The app bar, channel list, header and composer are a neutral layout, not the Teams client.",
    "The card is drawn by the adaptivecards library with a Teams-like host config, so spacing and input styling differ from Teams.",
    "The dialog frame follows Teams small, medium and large widths but is not the real task module.",
  ],
  chrome: {
    workspace: "Acme",
    conversation: {
      name: "Project launch",
      kind: "channel",
      topic: "Everything for the spring launch",
    },
    sidebar: [
      {
        title: "Acme Product",
        items: [
          { label: "General" },
          { label: "Project launch", active: true },
          { label: "Design reviews", unread: true },
          { label: "Support triage" },
        ],
      },
      { title: "Acme Marketing", items: [{ label: "General" }, { label: "Campaigns" }] },
    ],
  },
  messages: [
    {
      id: "request",
      author: { name: "Maya Chen", color: "#6b4fbb" },
      time: "9:41 AM",
      text: "Can we track the launch checklist from this channel? <at>Acme Tasks</at> can you set it up?",
    },
    {
      id: "app-card",
      author: { name: "Acme Tasks", kind: "app", color: "#0f766e" },
      time: "9:41 AM",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [
          { type: "TextBlock", text: "Launch checklist", size: "Large", weight: "Bolder" },
          {
            type: "TextBlock",
            text: "Spring launch · Acme Product",
            isSubtle: true,
            spacing: "None",
          },
          {
            type: "TextBlock",
            text: "Tasks you create stay linked to this channel, so everyone can follow progress.",
            wrap: true,
          },
          {
            type: "ColumnSet",
            columns: [
              {
                type: "Column",
                width: "stretch",
                items: [
                  { type: "TextBlock", text: "8", size: "ExtraLarge", color: "Good" },
                  { type: "TextBlock", text: "Done", isSubtle: true, spacing: "None" },
                ],
              },
              {
                type: "Column",
                width: "stretch",
                items: [
                  { type: "TextBlock", text: "4", size: "ExtraLarge", color: "Warning" },
                  { type: "TextBlock", text: "Open", isSubtle: true, spacing: "None" },
                ],
              },
              {
                type: "Column",
                width: "stretch",
                items: [
                  { type: "TextBlock", text: "1", size: "ExtraLarge", color: "Attention" },
                  { type: "TextBlock", text: "Blocked", isSubtle: true, spacing: "None" },
                ],
              },
            ],
          },
          {
            type: "FactSet",
            separator: true,
            facts: [
              { title: "Owner", value: "Maya Chen" },
              { title: "Due", value: "April 18" },
              { title: "Status", value: "On track" },
            ],
          },
        ],
        actions: [
          { type: "Action.Submit", id: "create_task", title: "Create task", style: "positive" },
          {
            type: "Action.Execute",
            id: "mark_reviewed",
            verb: "markReviewed",
            title: "Mark as reviewed",
          },
          { type: "Action.Submit", id: "dismiss", title: "Dismiss", associatedInputs: "none" },
        ],
      },
    },
  ],
  overlays: {
    "create-task": {
      title: "Create task",
      width: "medium",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [
          {
            type: "Input.Text",
            id: "title",
            label: "Title",
            value: "Draft the launch announcement",
            isRequired: true,
            errorMessage: "Enter a title",
          },
          {
            type: "Input.ChoiceSet",
            id: "assignee",
            label: "Assign to",
            style: "compact",
            value: "maya",
            choices: [
              { title: "Maya Chen", value: "maya" },
              { title: "Jon Okafor", value: "jon" },
              { title: "Priya Nair", value: "priya" },
            ],
          },
          { type: "Input.Date", id: "due", label: "Due date", value: "2026-04-18" },
        ],
        actions: [
          { type: "Action.Submit", id: "submit", title: "Create", style: "positive" },
          { type: "Action.Submit", id: "cancel", title: "Cancel", associatedInputs: "none" },
        ],
      },
    },
  },
  actions: {
    create_task: { open: "create-task" },
    mark_reviewed: { toast: "Checklist marked as reviewed" },
    dismiss: { toast: "Dismissed" },
    submit: { toast: "Task created" },
    cancel: { close: true },
  },
})
