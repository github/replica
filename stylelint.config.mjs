/**
 * Primer stylelint rules for Hub CSS. `npm run lint:css` reports issues without
 * failing CI; the Primer MCP `lint_css` tool also loads this config.
 */
export default {
  extends: ["@primer/stylelint-config"],
  ignoreFiles: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/storybook-static/**"],
}
