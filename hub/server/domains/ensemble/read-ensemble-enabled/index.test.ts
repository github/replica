import { describe, expect, it } from "vitest"

import { readEnsembleEnabled } from "."

describe("readEnsembleEnabled", () => {
  it.each([
    [undefined, false],
    ["", false],
    ["false", false],
    ["true", true],
  ])("reads %j as %s", (value, enabled) => {
    expect(readEnsembleEnabled(value)).toBe(enabled)
  })

  it.each(["TRUE", "1", "yes", " true"])("refuses the ambiguous value %j", (value) => {
    expect(() => readEnsembleEnabled(value)).toThrow("REPLICA_ENSEMBLE_ENABLED")
  })
})
