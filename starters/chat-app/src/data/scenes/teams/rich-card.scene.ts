import { defineScene } from "../model"

const logo = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0f766e"/><path d="M18 33l9 9 19-21" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
)}`

const banner = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b5fc7"/><stop offset="1" stop-color="#0f766e"/></linearGradient></defs><rect width="480" height="120" fill="url(#g)"/><circle cx="380" cy="30" r="46" fill="#fff" fill-opacity=".16"/><rect x="40" y="36" width="160" height="14" rx="7" fill="#fff" fill-opacity=".85"/><rect x="40" y="62" width="240" height="10" rx="5" fill="#fff" fill-opacity=".5"/><rect x="40" y="82" width="190" height="10" rx="5" fill="#fff" fill-opacity=".5"/></svg>',
)}`

export default defineScene({
  platform: "teams",
  id: "rich-card",
  title: "Rich card with sections",
  description:
    "A review request that shows containers, columns, facts, images, markdown, an inline card and a show or hide section.",
  provenance: "Original Acme example",
  approximations: [
    "The card is drawn by the adaptivecards library with a Teams-like host config. Teams adds its own card chrome and may differ in spacing.",
    "Action.Popover is not supported by the adaptivecards library, so the scene does not use it.",
    "Markdown supports paragraphs, lists, bold, italic, code and http links. Other markdown is shown as plain text.",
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
        ],
      },
    ],
  },
  messages: [
    {
      id: "review",
      author: { name: "Acme Reviews", kind: "app", color: "#0f766e" },
      time: "3:30 PM",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [
          {
            type: "Container",
            items: [
              {
                type: "ColumnSet",
                columns: [
                  {
                    type: "Column",
                    width: "auto",
                    items: [
                      { type: "Image", url: logo, size: "Small", altText: "Acme Reviews logo" },
                    ],
                  },
                  {
                    type: "Column",
                    width: "stretch",
                    verticalContentAlignment: "Center",
                    items: [
                      {
                        type: "TextBlock",
                        text: "Onboarding redesign",
                        weight: "Bolder",
                        wrap: true,
                      },
                      {
                        type: "TextBlock",
                        text: "Review requested by Priya Nair",
                        isSubtle: true,
                        spacing: "None",
                        wrap: true,
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: "Image",
            url: banner,
            size: "Stretch",
            altText: "Preview of the new onboarding screen",
            spacing: "Medium",
          },
          {
            type: "TextBlock",
            text: "**Summary**\n\nA shorter first-run flow with `3 steps` instead of 5. Read the [design notes](https://example.com/acme/notes) for the details.\n\n- Clearer empty state\n- Inline help on the first task\n- _New_ checklist",
            wrap: true,
          },
          {
            type: "FactSet",
            facts: [
              { title: "Status", value: "In review" },
              { title: "Reviewers", value: "3 of 4 approved" },
              { title: "Due", value: "Friday" },
            ],
          },
          {
            type: "Container",
            id: "details",
            isVisible: false,
            separator: true,
            style: "emphasis",
            items: [
              { type: "TextBlock", text: "Open questions", weight: "Bolder" },
              {
                type: "TextBlock",
                text: "Should the checklist stay visible after the first task? Which empty-state illustration do we use?",
                wrap: true,
              },
            ],
          },
        ],
        actions: [
          { type: "Action.Submit", id: "approve", title: "Approve", style: "positive" },
          {
            type: "Action.ToggleVisibility",
            id: "toggle_details",
            title: "Show details",
            targetElements: ["details"],
          },
          {
            type: "Action.ShowCard",
            title: "Add comment",
            card: {
              type: "AdaptiveCard",
              body: [
                {
                  type: "Input.Text",
                  id: "comment",
                  label: "Comment",
                  isMultiline: true,
                  placeholder: "What should change?",
                },
              ],
              actions: [{ type: "Action.Submit", id: "send_comment", title: "Send" }],
            },
          },
        ],
      },
    },
  ],
  actions: {
    approve: { toast: "Approved" },
    send_comment: { toast: "Comment sent" },
  },
})
