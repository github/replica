# Human review readiness

This policy applies only to agent PRs for Replica Hub. Apply it even when there is no automated gate.

## Ready for human review

Every Hub agent PR links the issue it resolves. Request human review only when every requirement below is marked PASS or N/A.

## Readiness record

Keep the readiness record in the PR description, between these markers:

```md
<!-- agent-readiness:start -->
<details>
<summary>Readiness: BLOCKED</summary>

Base: `<base SHA>` · Head: `<head SHA>`

| Requirement | Status | Evidence |
| --- | --- | --- |
| Acceptance criteria | `<status>` | `<evidence>` |
| Required CI | `<status>` | `<evidence>` |
| Regression test | `<status>` | `<evidence or N/A reason>` |
| Changed user journeys (screenshots and flow video) | `<status>` | `<evidence or N/A reason>` |
| Code review | `<status>` | `<verdict link>` |
| Test review | `<status>` | `<verdict link>` |
| Flow and UX review | `<status>` | `<verdict link or N/A reason>` |
| Conventions review | `<status>` | `<verdict link>` |

### Attempts

1. `<head SHA>`: what failed, what you changed.

</details>
<!-- agent-readiness:end -->
```

- Place it before the `Storybook screenshots` section, which stays last. Required Storybook screenshots stay in that section; link to them from the record.
- Edit only the text between the markers. Leave the rest of the description unchanged.
- Keep every requirement row, even when it does not apply.
- Set the summary to `PASS` or `BLOCKED`.
- Add one line to **Attempts** for each assessment. Never edit or remove earlier lines.

The record names the base and head commits it covers. A verdict or check result only counts for those exact commits. After any new commit, rebase, or base change, rerun the affected checks and reviews and update the record.

## Requirements

Mark each requirement with one status:

- **PASS:** The requirement is met and linked to evidence.
- **N/A:** The trigger does not apply. Give a concrete reason, such as "No user-visible path or outcome changed."
- **BLOCKED:** The requirement applies and is not met, or you cannot tell whether it is met.

You cannot waive a requirement that applies. Only a human reviewer can accept an exception.

- **Acceptance criteria:** Always applies. Meet every criterion and link it to specific evidence, such as a test result, recording, or documented verification.
- **Required CI:** Always applies. Every check the repository requires for the submitted revision has passed. Checks you ran locally do not count. Pending, missing, or failing required checks are BLOCKED. If you cannot determine which checks are required or what their results are, mark this BLOCKED.
- **Regression test:** Applies when the change corrects incorrect behavior. Link a focused test. Run the same test against the code before the fix and show that it fails because of the defect, then show that it passes with the fix. Record the command and the relevant output from both runs. A failure caused by setup, a missing dependency, or a missing interface does not prove the defect. If you cannot write such a test, mark this BLOCKED and explain why.
- **Changed user journeys:** Applies when the change alters a user-visible path or outcome. Attach or link screenshots and a flow video for each changed journey. Show the changed behavior and its outcome.

### Independent reviews

Record each role's status in its own row. For each required review, link the independent review agent's verdict for the recorded base and head. Mark the row PASS only if the verdict is PASS and no blocking findings remain. Mark a missing required verdict BLOCKED.

- **Code review:** Always applies. Check the change for correctness and regressions.
- **Test review:** Always applies. Check that tests cover the changed behavior or verify why no tests are needed.
- **Flow and UX review:** Applies when the changed user journeys requirement applies. Review each changed journey and its outcome using the screenshots and flow video. Otherwise, mark this row N/A and give a concrete reason.
- **Conventions review:** Always applies. Check the exact change against repository conventions.

## Retry and report blockers

If any requirement is BLOCKED, keep the PR in draft and start a repair cycle: fix the blocker, then rerun the affected checks and reviews and reassess every requirement.

You get the initial assessment plus at most two repair cycles, counted across all blockers. A new blocker does not reset the count. Waiting for a check that is already running does not count as a cycle. Stop sooner if there is no actionable fix. Resumed work gets a fresh budget of two repair cycles.

## Labels

For Hub agent PRs, put work state labels on the linked issue only, never on the PR. The PR shows its state through GitHub: draft means not ready, and a review request means ready. The linked issue has at most one of these labels:

- `agent-ready`: approved for an agent to start or resume.
- `agent-working`: an agent has claimed it.
- `blocked`: stopped until a person resolves the reported blocker.

When you start, replace `agent-ready` with `agent-working`.

When every requirement is PASS or N/A, mark the PR ready for review, request review, and remove `agent-working` from the issue.

If the bar is still unmet when you stop:

1. Leave the PR in draft and do not request human review.
2. On the issue, replace `agent-working` with `blocked`.
3. Comment on the issue with each BLOCKED requirement, what you tried, what is needed to unblock it, and a link to the PR. If you could not change the labels, say so in the comment.

When the blocker is resolved, a person replaces `blocked` with `agent-ready`. This returns the work to the agent queue. It does not mean the PR is ready for review; the agent reassesses every requirement with a new retry budget.
