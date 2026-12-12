# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

GitHub's Replica team, and the product, design and engineering people who use Replica to turn an idea into an interactive prototype. They come to it with a rough brief and want a working, reviewable prototype on a branch, not a chat transcript.

## Product Purpose

A proof of concept of GitHub Copilot built into Replica as a trusted advisor: brief → clarifying scope questions → Build it → Create PR, with team memories and Pick & polish feedback on the live preview. Success means the Replica team adopts this flow upstream into Replica itself.

## Positioning

Copilot runs on the person's own Copilot seat (GitHub sign-in, one container per person), inside Replica's own chrome and workflow. It advises through four lenses (Product, Engineering, Design, Content) and works on branches and pull requests, the way GitHub teams already ship.

## Operating Context

- Live at https://replica.agentsandhumans.ai/copilot/ (only the `/copilot*` route; the same host runs the live Replica Hub API).
- Pages: Welcome, Create, Prototypes, Notifications, Customize, Settings, and a session view with the conversation beside a canvas (Preview, Changes, Memories).
- Work ends in a branch (`copilot/<id>`) and a pull request; feedback arrives as Pick & polish notes on the preview.

## Capabilities and Constraints

- Real: GitHub sign-in, Copilot replies and scope checks, the screen Copilot designs at Build it, the feedback inbox.
- Simulated for the demo: build steps, file diffs, test runs, Create PR, and team memories (labelled "demo data"). Never present simulated output as real.
- Copilot-only: no other AI providers.
- Rate limits: 20 Copilot asks per person per hour; 5 feedback notes per hour.
- Strict CSP; the preview runs in a sandboxed frame and only ever shows Copilot's content as text.

## Brand Commitments

- Primer look: Primer Primitives tokens, Mona Sans, Octicons, Replica's chrome and its AsciiGradient theme field.
- The GitHub mark may appear where Replica (a GitHub team open-source project) is named; never use it to impersonate GitHub elsewhere.
- No rainbow gradients; icons are outlined; accent colour comes from the active theme.
- The Welcome character "Rep" is original to this project.

## Evidence on Hand

- Replica introduction video (YouTube `J2Z28CwIfsA`) and a still from it: `public/media/welcome-frame.jpg`.
- Upstream reference: the NETWORK101/replica fork and its Storybook (network101.github.io/replica).
- No real customers, usage numbers or testimonials exist; do not invent them.

## Product Principles

1. Show real work. Branches, diffs and PRs, not chat answers.
2. Honest about what's simulated. Demo data is always labelled.
3. Feel native to Replica and GitHub, so it can be adopted upstream unchanged.
4. Ask before building. Scope questions come before Build it, and Copilot recommends an answer.
5. The person stays in control: their seat, their branch, their review.

## Accessibility & Inclusion

Keyboard access throughout (including the graph and Pick & polish), visible focus, light and dark themes, and reduced-motion support.
