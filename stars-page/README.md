# Stars page

A full-screen page that shows the current star count for this repository and its history. It's built for an always-on office screen.

Each deployment shows one repository. The page uses the repository recorded in `stars.json` for both the chart and the live count.

## How it stays current

- **Live count:** the open page asks the public GitHub API for the star count every 5 minutes and moves today's point on the chart. It doesn't reload the screen or need a token. Five-minute checks use 12 of the 60 unauthenticated requests GitHub allows each network address per hour.
- **History:** the [Stars page workflow](../.github/workflows/stars-page.yml) runs every hour. It reads when each current stargazer starred the repository, rebuilds the daily running totals in `stars.json`, and redeploys the page. Stars that were later removed don't appear in the history.
- **Freshness:** the footer shows the last successful refresh. It turns yellow and says "Not updating" if 20 minutes pass without one.

## Turn it on

The workflow skips publishing until a maintainer turns it on:

1. In **Settings > Pages**, set **Source** to **GitHub Actions**.
2. In **Settings > Secrets and variables > Actions > Variables**, add `STARS_PAGE_ENABLED` with the value `true`.
3. Run the **Stars page** workflow from the **Actions** tab, or wait for the next hourly run.
4. Open the URL shown in the deployment and set the browser to full screen.

## Develop locally

```sh
node --test stars-page/stars.test.mjs
node stars-page/build.mjs _site
npx serve _site
```

Set `GITHUB_TOKEN` to avoid unauthenticated rate limits when building locally.
