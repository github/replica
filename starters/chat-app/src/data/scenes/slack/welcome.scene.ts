import { defineScene } from "../model"

export default defineScene({
  platform: "slack",
  id: "welcome",
  title: "App message with a modal",
  description: "A generic app posts a message with a button that opens a modal.",
  chrome: {
    workspace: "Acme",
    conversation: {
      name: "project-launch",
      kind: "channel",
      topic: "Everything for the spring launch",
    },
    sidebar: [
      {
        title: "Channels",
        items: [
          { label: "general" },
          { label: "project-launch", active: true },
          { label: "design-reviews", unread: true },
        ],
      },
      { title: "Direct messages", items: [{ label: "Maya Chen" }, { label: "Jon Okafor" }] },
      { title: "Apps", items: [{ label: "Acme Tasks" }] },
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
      id: "app-message",
      author: { name: "Acme Tasks", kind: "app", color: "#0f766e" },
      time: "9:41 AM",
      text: "Track the launch checklist from this channel.",
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: "*Track the launch checklist here.* Tasks you create stay linked to this channel.",
          },
        },
        {
          type: "actions",
          elements: [
            {
              type: "button",
              action_id: "create_task",
              style: "primary",
              text: { type: "plain_text", text: "Create task" },
            },
            { type: "button", action_id: "dismiss", text: { type: "plain_text", text: "Dismiss" } },
          ],
        },
      ],
    },
  ],
  overlays: {
    "create-task": {
      type: "modal",
      title: { type: "plain_text", text: "Create task" },
      submit: { type: "plain_text", text: "Create" },
      close: { type: "plain_text", text: "Cancel" },
      blocks: [
        {
          type: "input",
          block_id: "title",
          label: { type: "plain_text", text: "Title" },
          element: { type: "plain_text_input", action_id: "title" },
        },
      ],
    },
  },
  actions: {
    create_task: { open: "create-task" },
    dismiss: { toast: "Dismissed" },
    submit: { toast: "Task created" },
  },
})
