import { describe, expect, it } from "vitest"

import { parseMessageText } from "./format-text"

describe("parseMessageText", () => {
  it("splits bold, code and mentions out of plain text", () => {
    expect(parseMessageText("Hi <at>Acme Tasks</at>, **ship** `it` now")).toEqual([
      { kind: "text", value: "Hi " },
      { kind: "mention", value: "Acme Tasks" },
      { kind: "text", value: ", " },
      { kind: "bold", value: "ship" },
      { kind: "text", value: " " },
      { kind: "code", value: "it" },
      { kind: "text", value: " now" },
    ])
  })

  it("keeps markup-like text as plain text", () => {
    expect(parseMessageText("<b>not bold</b>")).toEqual([
      { kind: "text", value: "<b>not bold</b>" },
    ])
  })
})
