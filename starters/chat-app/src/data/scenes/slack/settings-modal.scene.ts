import { defineScene } from "../model"

const option = (text: string, value: string) => ({
  text: { type: "plain_text", text },
  value,
})

export default defineScene({
  platform: "slack",
  id: "settings-modal",
  title: "Settings modal with input blocks",
  description: "A modal that uses every common input block, then toasts or opens another scene.",
  chrome: {
    workspace: "Acme",
    conversation: { name: "ops-alerts", kind: "channel", topic: "Alerts from Acme Monitor" },
    sidebar: [
      {
        title: "Channels",
        items: [{ label: "general" }, { label: "ops-alerts", active: true }],
      },
      { title: "Apps", items: [{ label: "Acme Monitor" }] },
    ],
  },
  messages: [
    {
      id: "intro",
      author: { name: "Acme Monitor", kind: "app", color: "#2563eb" },
      time: "8:00 AM",
      text: "Alert settings for this channel.",
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: "*Alert settings for #ops-alerts*\nChoose what Acme Monitor posts here.",
          },
          accessory: {
            type: "button",
            action_id: "edit_settings",
            text: { type: "plain_text", text: "Edit settings" },
          },
        },
      ],
    },
  ],
  initialOverlay: "settings",
  overlays: {
    settings: {
      type: "modal",
      title: { type: "plain_text", text: "Alert settings" },
      submit: { type: "plain_text", text: "Save" },
      close: { type: "plain_text", text: "Cancel" },
      blocks: [
        {
          type: "input",
          block_id: "name",
          label: { type: "plain_text", text: "Rule name" },
          hint: { type: "plain_text", text: "Shown at the top of every alert." },
          element: {
            type: "plain_text_input",
            action_id: "name",
            initial_value: "Checkout latency",
          },
        },
        {
          type: "input",
          block_id: "severity",
          label: { type: "plain_text", text: "Minimum severity" },
          element: {
            type: "static_select",
            action_id: "severity",
            initial_option: option("Warning", "warning"),
            options: [
              option("Info", "info"),
              option("Warning", "warning"),
              option("Critical", "critical"),
            ],
          },
        },
        {
          type: "input",
          block_id: "services",
          label: { type: "plain_text", text: "Services" },
          element: {
            type: "multi_static_select",
            action_id: "services",
            placeholder: { type: "plain_text", text: "Select services" },
            options: [
              option("Checkout", "checkout"),
              option("Search", "search"),
              option("Notifications", "notifications"),
            ],
          },
        },
        {
          type: "input",
          block_id: "channels",
          label: { type: "plain_text", text: "Notify" },
          element: {
            type: "checkboxes",
            action_id: "notify",
            initial_options: [option("This channel", "channel")],
            options: [
              option("This channel", "channel"),
              option("On-call engineer", "oncall"),
              option("Email digest", "email"),
            ],
          },
        },
        {
          type: "input",
          block_id: "frequency",
          label: { type: "plain_text", text: "Frequency" },
          element: {
            type: "radio_buttons",
            action_id: "frequency",
            initial_option: option("As it happens", "instant"),
            options: [option("As it happens", "instant"), option("Hourly summary", "hourly")],
          },
        },
        {
          type: "input",
          block_id: "start",
          label: { type: "plain_text", text: "Start date" },
          element: { type: "datepicker", action_id: "start", initial_date: "2030-01-15" },
        },
        { type: "divider" },
        {
          type: "section",
          text: { type: "mrkdwn", text: "Need a different setup? Browse the examples instead." },
          accessory: {
            type: "button",
            action_id: "browse_examples",
            text: { type: "plain_text", text: "Browse examples" },
          },
        },
      ],
    },
  },
  actions: {
    edit_settings: { open: "settings" },
    submit: { toast: "Settings saved" },
    browse_examples: { goTo: "rich-message" },
  },
  provenance: "Original Acme example",
  approximations: [
    "Submitting never checks required fields, and the entered values are not kept.",
    "The workspace rail, search bar and composer are decorative.",
    "The date picker opens at its initial date.",
  ],
})
