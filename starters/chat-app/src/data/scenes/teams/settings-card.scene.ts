import { defineScene } from "../model"

export default defineScene({
  platform: "teams",
  id: "settings-card",
  title: "Settings card with inputs",
  description:
    "A bot in a direct chat shows every common Adaptive Card input. Saving shows a toast, and another button opens a different scene.",
  provenance: "Original Acme example",
  approximations: [
    "Inputs use the adaptivecards library's native controls with Teams-like styling. The Teams client draws its own dropdowns and date picker.",
    "Required inputs block Submit until they are filled, as in Teams. Buttons with associatedInputs set to none skip that check.",
    "The chat list and header are a neutral layout, not the Teams client.",
  ],
  chrome: {
    workspace: "Acme",
    conversation: { name: "Acme Tasks", kind: "direct" },
    sidebar: [
      {
        title: "Recent",
        items: [
          { label: "Acme Tasks", active: true },
          { label: "Maya Chen", unread: true },
          { label: "Jon Okafor" },
          { label: "Launch crew" },
        ],
      },
    ],
  },
  messages: [
    {
      id: "request",
      author: { name: "Priya Nair", color: "#1d4ed8" },
      time: "10:02 AM",
      text: "Show my notification settings",
    },
    {
      id: "settings",
      author: { name: "Acme Tasks", kind: "app", color: "#0f766e" },
      time: "10:02 AM",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [
          { type: "TextBlock", text: "Notification settings", size: "Large", weight: "Bolder" },
          {
            type: "TextBlock",
            text: "Choose how Acme Tasks keeps you posted.",
            isSubtle: true,
            wrap: true,
            spacing: "None",
          },
          {
            type: "Input.ChoiceSet",
            id: "frequency",
            label: "Digest",
            style: "compact",
            value: "daily",
            choices: [
              { title: "As things happen", value: "instant" },
              { title: "Hourly", value: "hourly" },
              { title: "Daily", value: "daily" },
              { title: "Weekly", value: "weekly" },
            ],
          },
          {
            type: "Input.ChoiceSet",
            id: "scope",
            label: "Notify me about",
            style: "expanded",
            value: "mentions",
            choices: [
              { title: "Tasks assigned to me", value: "assigned" },
              { title: "Mentions", value: "mentions" },
              { title: "Everything in my teams", value: "all" },
            ],
          },
          {
            type: "Input.ChoiceSet",
            id: "events",
            label: "Include",
            style: "expanded",
            isMultiSelect: true,
            value: "comments,due",
            choices: [
              { title: "Comments", value: "comments" },
              { title: "Status changes", value: "status" },
              { title: "Due dates", value: "due" },
            ],
          },
          {
            type: "Input.Toggle",
            id: "quiet",
            title: "Pause notifications outside work hours",
            value: "true",
            valueOn: "true",
            valueOff: "false",
          },
          {
            type: "Input.Text",
            id: "email",
            label: "Backup email",
            placeholder: "name@acme.example",
            style: "Email",
          },
          { type: "Input.Date", id: "snooze", label: "Snooze until" },
        ],
        actions: [
          { type: "Action.Submit", id: "save", title: "Save settings", style: "positive" },
          {
            type: "Action.Submit",
            id: "view_tasks",
            title: "View my tasks",
            associatedInputs: "none",
          },
        ],
      },
    },
  ],
  actions: {
    save: { toast: "Settings saved" },
    view_tasks: { goTo: "task-dialog" },
  },
})
