import { defineScene } from "../model"

export default defineScene({
  platform: "teams",
  id: "private-reply",
  title: "Private bot reply",
  description:
    "A person asks a bot a question in a channel. The reply is only visible to them and offers actions.",
  provenance: "Original Acme example",
  approximations: [
    'The "Only visible to you" label and dashed treatment are neutral. Teams does not mark private bot replies this way.',
    "Action.OpenUrl does not open a page. It reports its id, and the scene shows a toast instead.",
    "The channel list, header and composer are a neutral layout, not the Teams client.",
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
          { label: "Design reviews" },
        ],
      },
    ],
  },
  messages: [
    {
      id: "question",
      author: { name: "Jon Okafor", color: "#9a3412" },
      time: "11:20 AM",
      text: "<at>Acme Tasks</at> what is due this week?",
    },
    {
      id: "reply",
      author: { name: "Acme Tasks", kind: "app", color: "#0f766e" },
      time: "11:20 AM",
      ephemeral: true,
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [
          { type: "TextBlock", text: "3 tasks are due this week", weight: "Bolder" },
          {
            type: "Container",
            separator: true,
            items: [
              {
                type: "ColumnSet",
                columns: [
                  {
                    type: "Column",
                    width: "stretch",
                    items: [{ type: "TextBlock", text: "Finalize launch checklist", wrap: true }],
                  },
                  {
                    type: "Column",
                    width: "auto",
                    items: [{ type: "TextBlock", text: "Tue", isSubtle: true }],
                  },
                ],
              },
              {
                type: "ColumnSet",
                columns: [
                  {
                    type: "Column",
                    width: "stretch",
                    items: [{ type: "TextBlock", text: "Review onboarding copy", wrap: true }],
                  },
                  {
                    type: "Column",
                    width: "auto",
                    items: [{ type: "TextBlock", text: "Wed", isSubtle: true }],
                  },
                ],
              },
              {
                type: "ColumnSet",
                columns: [
                  {
                    type: "Column",
                    width: "stretch",
                    items: [{ type: "TextBlock", text: "Send the press kit", wrap: true }],
                  },
                  {
                    type: "Column",
                    width: "auto",
                    items: [
                      { type: "TextBlock", text: "Fri", color: "Attention", weight: "Bolder" },
                    ],
                  },
                ],
              },
            ],
          },
        ],
        actions: [
          { type: "Action.Submit", id: "share", title: "Share with channel", style: "positive" },
          {
            type: "Action.OpenUrl",
            id: "open_board",
            title: "Open board",
            url: "https://example.com/acme/board",
          },
          { type: "Action.Submit", id: "dismiss", title: "Dismiss", associatedInputs: "none" },
        ],
      },
    },
  ],
  actions: {
    share: { toast: "Shared with the channel" },
    open_board: { toast: "This would open the board" },
    dismiss: { toast: "Dismissed" },
  },
})
