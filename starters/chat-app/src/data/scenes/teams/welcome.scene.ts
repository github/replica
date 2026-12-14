import { defineScene } from "../model"

export default defineScene({
  platform: "teams",
  id: "welcome",
  title: "App card with a dialog",
  description: "A generic app posts a card with a button that opens a dialog.",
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
        ],
      },
    ],
  },
  messages: [
    {
      id: "request",
      author: { name: "Maya Chen", color: "#6b4fbb" },
      time: "9:41 AM",
      text: "Can we track the launch checklist from this channel?",
    },
    {
      id: "app-card",
      author: { name: "Acme Tasks", kind: "app", color: "#0f766e" },
      time: "9:41 AM",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [
          { type: "TextBlock", text: "Track the launch checklist here", weight: "Bolder" },
          {
            type: "TextBlock",
            text: "Tasks you create stay linked to this channel.",
            wrap: true,
          },
        ],
        actions: [
          { type: "Action.Submit", id: "create_task", title: "Create task" },
          { type: "Action.Submit", id: "dismiss", title: "Dismiss" },
        ],
      },
    },
  ],
  overlays: {
    "create-task": {
      title: "Create task",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [{ type: "Input.Text", id: "title", label: "Title" }],
        actions: [
          { type: "Action.Submit", id: "submit", title: "Create" },
          { type: "Action.Submit", id: "cancel", title: "Cancel" },
        ],
      },
    },
  },
  actions: {
    create_task: { open: "create-task" },
    dismiss: { toast: "Dismissed" },
    submit: { toast: "Task created" },
    cancel: { close: true },
  },
})
