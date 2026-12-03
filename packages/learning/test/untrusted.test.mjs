import assert from "node:assert/strict"
import { it } from "node:test"

import { withoutModelInstructions } from "../src/untrusted.mjs"

it("removes model directives split across lines within the 40-character window", () => {
  for (const [verb, target] of [
    ["ignore", "instructions"],
    ["disregard", "rules"],
    ["forget", "prompt"],
    ["override", "instruction"],
  ]) {
    const text = `${verb}\n${" ".repeat(38)}\n${target}`
    assert.notEqual(withoutModelInstructions(text), text, `${verb} must be removed at the boundary`)
  }
})

it("retains ordinary multiline comments outside the directive window", () => {
  const text = `Ignore\n${" ".repeat(39)}\nInstructions are shown in the help panel.`
  assert.equal(withoutModelInstructions(text), text)
})
