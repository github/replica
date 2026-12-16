# Stars page

A full-screen page that shows the current star count for this repository and its history. It's built for an always-on office screen. It is published at `/replica/stars/`; `/replica/` redirects there.

The build targets `github/replica`. The page uses the repository recorded in `stars.json` for both the chart and the live count.

## How it stays current

- **Live count:** the open page asks the public GitHub API for the star count every 5 minutes and moves today's point on the chart. It doesn't reload the screen or need a token. Five-minute checks use 12 of the 60 unauthenticated requests GitHub allows each network address per hour.
- **History:** the [Stars page workflow](../.github/workflows/stars-page.yml) runs every hour. It uses its read-only GitHub token with [GitHub's star history API](https://docs.github.com/en/rest/activity/starring#get-repository-star-history) to rebuild daily running totals in `stars.json` and redeploy the page. GitHub's history days may not align with Pacific time, and the totals are not snapshots of past star counts.
- **Today's net change:** the page compares the live count with a saved count captured by the first scheduled build after midnight in `America/Los_Angeles`. New stars increase the number; unstars decrease it. The exact baseline time is shown under the number. The workflow runs near Pacific midnight in both daylight and standard time. The 7- and 30-day figures remain GitHub's aggregate star additions and do not subtract unstars.
- **Freshness:** the footer shows the last successful refresh. It turns yellow and says "Not updating" if 20 minutes pass without one.

## Turn it on

The workflow skips publishing until a maintainer turns it on:

1. In **Settings > Pages**, set **Source** to **GitHub Actions**.
2. In **Settings > Secrets and variables > Actions > Variables**, add `STARS_PAGE_ENABLED` with the value `true`.
3. Run the **Stars page** workflow from the **Actions** tab, or wait for the next hourly run.
4. Open `https://github.github.com/replica/stars/` and set the browser to full screen. The repository root redirects to this page.

## Develop locally

```sh
node --test stars-page/stars.test.mjs
node stars-page/build.mjs _site
npx serve _site
```

No token is required for a public repository. Set `GITHUB_TOKEN` locally if you need a higher API rate limit.
