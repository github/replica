import { defineScene } from "../model"

export default defineScene({
  platform: "teams",
  id: "task-dialog",
  title: "Task dialog from a message card",
  description:
    "A card on a message opens a large dialog with a text area, pickers, a date and a toggle. Creating the task shows a toast.",
  provenance: "Original Acme example",
  approximations: [
    "The dialog frame follows Teams large width but is not the real task module. It has no loading state or iframe.",
    "Inputs use the adaptivecards library's native controls with Teams-like styling.",
    "The channel list, header and composer are a neutral layout, not the Teams client.",
  ],
  chrome: {
    workspace: "Acme",
    conversation: {
      name: "Design reviews",
      kind: "channel",
      topic: "Share work early and decide together",
    },
    sidebar: [
      {
        title: "Acme Product",
        items: [
          { label: "General" },
          { label: "Project launch" },
          { label: "Design reviews", active: true },
          { label: "Support triage", unread: true },
        ],
      },
    ],
  },
  messages: [
    {
      id: "notes",
      author: { name: "Priya Nair", color: "#1d4ed8" },
      time: "2:15 PM",
      text: "Notes from today's review: the first-run empty state needs clearer next steps. **Owner needed** before Friday.",
    },
    {
      id: "prompt",
      author: { name: "Acme Tasks", kind: "app", color: "#0f766e" },
      time: "2:15 PM",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [
          { type: "TextBlock", text: "Turn this message into a task?", weight: "Bolder" },
          {
            type: "Container",
            style: "emphasis",
            items: [
              {
                type: "TextBlock",
                text: "The first-run empty state needs clearer next steps.",
                wrap: true,
                isSubtle: true,
              },
            ],
          },
        ],
        actions: [
          { type: "Action.Submit", id: "new_task", title: "Create task", style: "positive" },
          { type: "Action.Submit", id: "not_now", title: "Not now", associatedInputs: "none" },
        ],
      },
    },
  ],
  overlays: {
    "task-form": {
      title: "New task",
      width: "large",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [
          {
            type: "Input.Text",
            id: "title",
            label: "Title",
            value: "Clarify first-run empty state",
            isRequired: true,
            errorMessage: "Enter a title",
          },
          {
            type: "Input.Text",
            id: "description",
            label: "Description",
            isMultiline: true,
            placeholder: "Add context for whoever picks this up",
          },
          {
            type: "ColumnSet",
            columns: [
              {
                type: "Column",
                width: "stretch",
                items: [
                  {
                    type: "Input.ChoiceSet",
                    id: "assignee",
                    label: "Assign to",
                    style: "compact",
                    value: "priya",
                    choices: [
                      { title: "Priya Nair", value: "priya" },
                      { title: "Maya Chen", value: "maya" },
                      { title: "Jon Okafor", value: "jon" },
                    ],
                  },
                ],
              },
              {
                type: "Column",
                width: "stretch",
                items: [{ type: "Input.Date", id: "due", label: "Due date", value: "2026-04-17" }],
              },
            ],
          },
          {
            type: "Input.ChoiceSet",
            id: "priority",
            label: "Priority",
            style: "expanded",
            value: "medium",
            choices: [
              { title: "Low", value: "low" },
              { title: "Medium", value: "medium" },
              { title: "High", value: "high" },
            ],
          },
          {
            type: "Input.Toggle",
            id: "notify",
            title: "Tell the channel when it is done",
            value: "true",
            valueOn: "true",
            valueOff: "false",
          },
        ],
        actions: [
          { type: "Action.Submit", id: "create", title: "Create task", style: "positive" },
          { type: "Action.Submit", id: "cancel", title: "Cancel", associatedInputs: "none" },
        ],
      },
    },
  },
  actions: {
    new_task: { open: "task-form" },
    not_now: { toast: "Okay, no task created" },
    create: { toast: "Task created" },
    cancel: { close: true },
  },
})
