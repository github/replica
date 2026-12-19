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
          type: "header",
          text: { type: "plain_text", text: "Spring launch checklist", emoji: true },
        },
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: "*Track the launch checklist here.* Tasks you create stay linked to this channel, and everyone in it can follow along.",
          },
        },
        {
          type: "section",
          fields: [
            { type: "mrkdwn", text: "*Open tasks*\n12" },
            { type: "mrkdwn", text: "*Due this week*\n3" },
            { type: "mrkdwn", text: "*Owner*\nMaya Chen" },
            { type: "mrkdwn", text: "*Status*\n:large_green_circle: On track" },
          ],
        },
        {
          type: "context",
          elements: [{ type: "mrkdwn", text: "Updated just now by *Acme Tasks*" }],
        },
        { type: "divider" },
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
          element: {
            type: "plain_text_input",
            action_id: "title",
            placeholder: { type: "plain_text", text: "Write the announcement post" },
          },
        },
        {
          type: "input",
          block_id: "assignee",
          label: { type: "plain_text", text: "Assignee" },
          element: {
            type: "static_select",
            action_id: "assignee",
            placeholder: { type: "plain_text", text: "Choose a teammate" },
            options: [
              { text: { type: "plain_text", text: "Maya Chen" }, value: "maya" },
              { text: { type: "plain_text", text: "Jon Okafor" }, value: "jon" },
            ],
          },
        },
        {
          type: "input",
          block_id: "notes",
          optional: true,
          label: { type: "plain_text", text: "Notes" },
          element: { type: "plain_text_input", action_id: "notes", multiline: true },
        },
      ],
    },
  },
  actions: {
    create_task: { open: "create-task" },
    dismiss: { toast: "Dismissed" },
    submit: { toast: "Task created" },
  },
  provenance: "Original Acme example",
  approximations: [
    "The workspace rail, search bar and composer are decorative.",
    "The Today divider is always shown, and times are plain text.",
    "Submitting a modal never checks required fields.",
    "Emoji are drawn from your system emoji font.",
  ],
})
