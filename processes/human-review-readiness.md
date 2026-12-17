# Human review readiness

This process applies to agent-authored PRs across all projects in public `github/replica`. Human-authored PRs, including community contributions, follow the regular contribution process. Every covered PR must resolve an issue in private `github/replica-internal` and link to it. Apply this process even when there is no automated gate.

## Work across repositories

Issues live in private `github/replica-internal`. Code and PRs live in public `github/replica`.

1. Read the issue and change its work state labels in `github/replica-internal`.
2. Create the branch, push commits, and open the PR in `github/replica`.
3. Link the issue from the PR using the full reference `github/replica-internal#<number>`.

The agent needs access to both repositories. If you cannot read the issue or change its labels, stop and report an access blocker. Report it on the private issue when possible; otherwise, report it in the requesting session. Keep any existing PR in draft.

Keep private issue text out of public PR descriptions, readiness records, commits, and review threads. This includes issue titles, descriptions, comments, and acceptance criteria wording. Describe the change and its evidence in the PR's own words, using only information safe to publish; paraphrasing does not make private information public. Keep sensitive supporting evidence on the private issue and reference it without copying its contents.

## Ready for human review

Request human review only when every requirement below is marked PASS or N/A.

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
| Changed user journeys | `<status>` | `<evidence or N/A reason>` |
| Code review | `<status>` | `<verdict link>` |
| Test review | `<status>` | `<verdict link>` |
| Flow and UX review | `<status>` | `<verdict link or N/A reason>` |
| Conventions review | `<status>` | `<verdict link>` |

### Attempts

1. `<head SHA>`: what failed, what you changed.

</details>
<!-- agent-readiness:end -->
```

- Place it at the end of `What changes`, before the `Storybook screenshots` section when that section is present. Keep `Storybook screenshots` last and link required screenshots from the record. For Hub or canvas UI changes, include the required Storybook evidence there; see the [Storybook guide](../hub/docs/storybook.md#ui-changes-and-pull-request-evidence). This project-specific requirement does not apply to other projects.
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
- **Changed user journeys:** Applies when the change alters a user-visible path or outcome. Show each changed journey and its outcome: use screenshots and a flow video for UI journeys, or the command or trigger and its captured result for non-UI journeys. If required evidence is unavailable, mark this BLOCKED and explain what is needed.

### Independent reviews

Record each role's status in its own row. For each required review, link the independent review agent's verdict for the recorded base and head. Mark the row PASS only if the verdict is PASS and no blocking findings remain. Mark a missing required verdict BLOCKED, including when no reviewer is available, and report what reviewer is needed.

- **Code review:** Always applies. Check the change for correctness and regressions.
- **Test review:** Always applies. Check that tests cover the changed behavior or verify why no tests are needed.
- **Flow and UX review:** Applies when the changed user journeys requirement applies. Review each changed journey and its outcome using the evidence recorded for that journey. Otherwise, mark this row N/A and give a concrete reason.
- **Conventions review:** Always applies. Check the exact change against repository conventions.

## Retry and report blockers

If any requirement is BLOCKED, keep the PR in draft and start a repair cycle: fix the blocker, then rerun the affected checks and reviews and reassess every requirement.

You get the initial assessment plus at most two repair cycles, counted across all blockers. A new blocker does not reset the count. Waiting for a check that is already running does not count as a cycle. Stop sooner if there is no actionable fix. Resumed work gets a fresh budget of two repair cycles.

## Labels

For agent PRs, put work state labels on the linked issue in `github/replica-internal` only, never on the PR in `github/replica`. These labels exist only in `github/replica-internal`. The PR shows its state through GitHub: draft means not ready, and a review request means ready. The linked issue has at most one of these labels:

- `agent-ready`: approved for an agent to start or resume.
- `agent-working`: an agent has claimed it.
- `blocked`: stopped until a person resolves the reported blocker.

When you start, replace `agent-ready` with `agent-working`.

When every requirement is PASS or N/A, mark the PR ready for review, request review, and remove `agent-working` from the issue.

If the bar is still unmet when you stop:

1. Leave the PR in draft and do not request human review.
2. On the issue, replace `agent-working` with `blocked`.
3. Comment on the private issue with each BLOCKED requirement, what you tried, what is needed to unblock it, and a link to the public PR. If you could not change the labels, say so in the comment. If you cannot comment on the issue, report the blocker in the requesting session.

When the blocker is resolved, a person replaces `blocked` with `agent-ready`. This returns the work to the agent queue. It does not mean the PR is ready for review; the agent reassesses every requirement with a new retry budget.

## After merge

Closing keywords across this public PR and private issue pair are unverified. The implementing agent checks the issue in `github/replica-internal` after the PR merges in `github/replica`. If the issue is still open, the agent closes it and comments on it with the merged PR link. If the agent cannot close or comment on the issue, report the blocker in the requesting session and hand it to the maintainer responsible for the merge.
