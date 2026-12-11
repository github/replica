import {
  scriptedBaselineHtml,
  scriptedEchoEdits,
  scriptedLoomCorrection,
  scriptedLoomFirstAttempt,
} from "./constants.ts"
import type { ScriptedSeatAdapter } from "./types.ts"

/**
 * A deterministic stand-in for the agent seats, used for demonstrations and tests.
 *
 * Nothing it returns was written by a model. Its origin is always "SCRIPTED", and Hub labels its
 * work that way. Loom's first attempt deliberately rewrites copy, which Loom may not change, so
 * the demonstration exercises a real policy rejection and corrective attempt.
 */
export function createScriptedSeatAdapter(): ScriptedSeatAdapter {
  return {
    origin: "SCRIPTED",
    frameBrief: (task) =>
      Promise.resolve({
        acceptanceCriteria: [
          "A first-time developer can see which permissions are requested and why before connecting.",
          "Setup progress shows the current step and what remains.",
          "There is exactly one clear next action on the page.",
          "The page meets WCAG 2.2 AA contrast and has a logical heading order.",
        ],
        rationale: `Framed "${task.title}" around trust, progress, and a single next action.`,
      }),
    createBaseline: () =>
      Promise.resolve({
        html: scriptedBaselineHtml,
        rationale: "Working baseline: the permission list, setup steps, and connect action.",
      }),
    proposeChange: (input) => {
      if (input.seat === "echo") {
        return Promise.resolve({
          edits: scriptedEchoEdits,
          rationale: [
            "Explains each permission in plain language, names the current step, and makes the button say what happens next.",
            ...input.guidance.map((rule) => `Followed approved guidance: ${rule}`),
          ].join(" "),
        })
      }
      return Promise.resolve(
        input.correction
          ? {
              edits: scriptedLoomCorrection,
              rationale:
                "Corrected: hierarchy and progress emphasis through styles only. The heading wording is left to Echo.",
            }
          : {
              edits: scriptedLoomFirstAttempt,
              rationale: "Strengthens hierarchy and progress emphasis, and shortens the heading.",
            },
      )
    },
  }
}
