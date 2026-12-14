import { defineScene } from "../model"

export default defineScene({
  platform: "slack",
  id: "ephemeral-reply",
  title: "Slash command reply only you can see",
  description:
    "A generic app answers a slash command with a message that only the person who ran it can see.",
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
          { label: "design-reviews" },
        ],
      },
      { title: "Direct messages", items: [{ label: "Maya Chen", unread: true }] },
      { title: "Apps", items: [{ label: "Acme Tasks" }] },
    ],
  },
  messages: [
    {
      id: "question",
      author: { name: "Jon Okafor", color: "#b45309" },
      time: "10:12 AM",
      text: "Does anyone know what is still open for Thursday?",
    },
    {
      id: "reply",
      author: { name: "Acme Tasks", kind: "app", color: "#0f766e" },
      time: "10:13 AM",
      ephemeral: true,
      text: "You have 3 tasks due this week.",
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: "*You have 3 tasks due this week*\n• Review the launch email · due *Tue*\n• Final QA pass · due *Wed*\n• Publish the changelog · due *Thu*",
          },
        },
        {
          type: "context",
          elements: [{ type: "mrkdwn", text: "Run `/tasks due` any time to see this list." }],
        },
        {
          type: "actions",
          elements: [
            {
              type: "button",
              action_id: "share",
              style: "primary",
              text: { type: "plain_text", text: "Share in channel" },
            },
            {
              type: "button",
              action_id: "open_tasks",
              text: { type: "plain_text", text: "Open tasks" },
            },
            { type: "button", action_id: "dismiss", text: { type: "plain_text", text: "Dismiss" } },
          ],
        },
      ],
    },
  ],
  actions: {
    share: { toast: "Shared in #project-launch" },
    open_tasks: { goTo: "welcome" },
    dismiss: { toast: "Dismissed" },
  },
  provenance: "Original Acme example",
  approximations: [
    "The slash command you typed is not shown, and the composer is decorative.",
    "Dismiss shows a toast and keeps the message on screen.",
    "The workspace rail and search bar are decorative.",
  ],
})
