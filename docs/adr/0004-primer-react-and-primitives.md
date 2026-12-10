# ADR 0004: Primer React and Primer Primitives for Hub and the prototype canvas

Status: accepted on December 10, 2026. Migration started with the prototype canvas and its shared components. Existing Hub screens move as they change.

## Context

Hub and the Replica prototype canvas are product interfaces: people sign in, review Builds, leave comments, and change settings. Both share their interface source under `hub/client/`.

They are built on [Primer Brand](https://primer.style/brand) (`@primer/react-brand`). Brand is GitHub's design system for marketing pages. It has no dialogs, toasts, switches, segmented controls, or counters, and few other application controls.

Hub's [coding conventions](../../hub/docs/coding-conventions.md#interface) told contributors to build their own control when Brand lacked one, rather than import `@primer/react`. As a result:

- Hub owns 16 `hub-*` base components, such as `hub-confirm-dialog`, `hub-toast`, `hub-switch`, and `hub-segmented-control`. Each needs its own accessibility, theming, tests, and stories.
- Hub styles read semantic `--hub-*` variables that [`client/tokens/base.css`](../../hub/client/tokens/base.css) maps onto Brand variables, and often override Brand's marketing styles to fit an application.
- Hub and the canvas look different from the GitHub product they sit next to.
- Agents and contributors cannot rely on the Primer documentation, examples, or the Primer MCP server for these custom controls.

## Decision

Hub and the prototype canvas move to [Primer React](https://primer.style/product/getting-started/react) (`@primer/react`) for components and [Primer Primitives](https://primer.style/product/primitives) (`@primer/primitives`) for design tokens.

- New interface code uses Primer React components first.
- New styles use Primer Primitives CSS variables directly, such as `--bgColor-default` and `--fgColor-muted`, instead of adding `--hub-*` variables.
- A Hub-owned control is built only when Primer React has no suitable component. Before building one, check whether a Primer React component or pattern can be composed instead.
- Existing `hub-*` components and `--hub-*` variables are replaced with their Primer equivalents as their screens change. When a custom component has a direct Primer replacement, remove it rather than keeping both.
- Primer Brand is removed once nothing imports it.

This decision covers Hub and the canvas only. Starters keep their own component libraries, and the build action and shared packages are unaffected.

## Consequences

- Hub maintains fewer custom components and fewer style overrides. Primer owns the accessibility, keyboard behavior, and theming of the components it provides.
- Hub and the canvas match GitHub product interfaces, and light, dark, and high-contrast themes come from Primer.
- Agents and contributors can use Primer's documentation and the Primer MCP server for components and tokens.
- Until the migration finishes, Hub ships both Primer Brand and Primer React, which adds bundle size and two theming systems. Theme providers must keep portals, such as dialogs and toasts, on the resolved theme.
- Replacing components changes markup and appearance. Each migrated screen needs updated stories, tests, and screenshots under the [Storybook requirements](../../hub/docs/storybook.md#ui-changes-and-pull-request-evidence).
- The canvas bundle grows, so canvas asset checks will fail until the rebuilt assets are committed.
- Primer React follows the GitHub product's release pace, so Hub inherits its deprecations and breaking changes.

## Alternatives

- **Keep Primer Brand and build missing controls:** Rejected. Hub would keep building and maintaining application controls that Primer React already provides, and keep overriding marketing styles.
- **Keep Primer Brand components but switch tokens to Primer Primitives:** Rejected. It aligns colors and spacing but leaves the custom controls and the mismatch with GitHub product interfaces.
- **Adopt another component library:** Rejected. It would not match GitHub product interfaces and would not be covered by Primer's documentation and tooling.
