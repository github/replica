# Platform limits

Use these tables when writing or reviewing a payload. The renderers in this app do not enforce them. A payload that exceeds a limit can still look right here and be rejected by the product.

Source key:

- **Installed**: read from the package in `node_modules` at the version in `package.json`.
- **Documented**: the platform's published documentation as the author knew it. Check the current documentation before relying on a number, and treat it as unverified.

## Slack Block Kit

### What the renderer draws (installed)

`@nkootstra/block-kit` renders these block types: `actions`, `alert`, `callout`, `card`, `carousel`, `condition`, `contact_card`, `container`, `context`, `context_actions`, `data_table`, `data_visualization`, `divider`, `file`, `header`, `image`, `input`, `markdown`, `plan`, `rich_text`, `section`, `table`, `task_card` and `video`. Any other type shows its name with the title "Not rendered yet".

Several of these are newer or narrower than the classic set. Use `actions`, `context`, `divider`, `header`, `image`, `input`, `markdown`, `rich_text`, `section` and `table` unless the product team confirms the others are available to their app.

### Counts and lengths (documented)

| Item | Limit |
| --- | --- |
| Blocks in a message | 50 |
| Blocks in a modal or Home tab | 100 |
| Message `text` | 40,000 characters. Slack recommends far less |
| `section` text | 3,000 characters |
| `section` fields | 10 fields, 2,000 characters each |
| `header` text | 150 characters, plain text only |
| `markdown` block text | 12,000 characters in total per payload |
| `context` elements | 10 |
| `actions` elements | 25 |
| Button text | 75 characters |
| `action_id` | 255 characters, unique within the view or message |
| `block_id` | 255 characters, unique within the view or message |
| Button `value` | 2,000 characters |
| Image `alt_text` | 2,000 characters. The image URL must be public |
| Static select options | 100 |
| Overflow menu options | 2 to 5 |
| Checkboxes and radio options | 10 |
| `plain_text_input` `max_length` | 3,000 characters unless set lower |
| Input `label` and `hint` | 2,000 characters each |
| Option `text` | 75 characters |

### Modals (documented)

| Item | Limit |
| --- | --- |
| `title` | 24 characters, plain text |
| `submit` and `close` | 24 characters each. `submit` is required when the view has an `input` block |
| `callback_id` | 255 characters |
| `private_metadata` | 3,000 characters |
| Stacked views | 3 |

The renderer reads only `title`, `submit`, `close` and `blocks`. Other view fields are ignored.

### mrkdwn and rich_text

- `mrkdwn` text objects accept `*bold*`, `_italic_`, `~strike~`, `` `code` ``, fenced blocks, `> quote`, `<https://example.com|label>`, `<@USERID>`, `<#CHANNELID>`, `<!here>` and `:emoji:`. The package's mrkdwn parser handles these (installed). Real Slack uses one asterisk for bold, not two.
- `plain_text` objects show text exactly and accept `emoji: true`. A `header` and a button label must use `plain_text`.
- `rich_text` is a structured form: `rich_text_section`, `rich_text_list`, `rich_text_preformatted` and `rich_text_quote`, with elements such as `text`, `link`, `user`, `channel` and `emoji`. Choose `rich_text` over `mrkdwn` when you copy a message that a person typed, and `mrkdwn` for app-authored text.
- `table` cell types and row and column limits (documented, unverified): treat it as a recent block, and check the current documentation for row and column maximums.

## Adaptive Cards

### Schema and elements (installed, `adaptivecards` 3.0.6)

- The library parses schema versions up to 1.6. Teams clients document support up to 1.5 in messages (documented), so existing scenes set `"version": "1.5"`. A card that needs a 1.6 feature may render here and fail in Teams.
- Elements registered: `Container`, `TextBlock`, `RichTextBlock`, `TextRun`, `Image`, `ImageSet`, `Media`, `FactSet`, `ColumnSet`, `ActionSet`, `Table`, `Carousel`, `Input.Text`, `Input.Date`, `Input.Time`, `Input.Number`, `Input.ChoiceSet` and `Input.Toggle`.
- Actions registered: `Action.OpenUrl`, `Action.Submit`, `Action.ShowCard`, `Action.ToggleVisibility` and `Action.Execute`. Anything else, such as `Action.Popover`, is skipped and listed in a "Not rendered" note.
- The host config sets at most 6 actions per `actions` array, 14 px default text, 16 px card padding and inline `Action.ShowCard`.

### Teams specifics

| Item | Detail |
| --- | --- |
| Card width | Teams shows a card at a standard width. `"msteams": { "width": "Full" }` asks for full width (documented). This app draws 520 px, or full width for `Full` (installed) |
| Mentions | Use `<at>Name</at>` in `TextBlock` text with a matching `msteams.entities` entry (documented). This app does not resolve mentions in cards |
| Submitting | `Action.Submit` with `data.msteams` can invoke a task module or send a message (documented). This app only reports the action `id` |
| `Action.Execute` | Used for Universal Actions, with `verb` and `data` (documented). Give it an `id` to use it in `actions` |
| `Action.OpenUrl` | Opens a link in Teams. This app shows a toast through `actions` and does not open it |
| Task module dialog sizes | `small`, `medium`, `large`, or a pixel height and width (documented). This app maps `small`, `medium` and `large` |
| Payload size | A message carries roughly 28 KB of card JSON including data (documented, unverified) |
| Images | Use `https` URLs or data URIs. Teams does not load images from private hosts (documented, unverified) |

## Not verified

- Every number marked documented. Re-check it before quoting it in a review.
- The `table` block row and column limits.
- Which Teams clients support Adaptive Card 1.6 today.
