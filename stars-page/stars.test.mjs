import assert from "node:assert/strict";
import { test } from "node:test";
import { applyLiveCount, changeOver, chartGeometry, dailyTotals } from "./stars.mjs";

test("dailyTotals combines GitHub's newest-first weeks and fills quiet days through today", () => {
  const daily = dailyTotals([
    { week: Date.parse("2026-12-06") / 1000, days: [3, 0, 5, 0, 0, 0, 0] },
    { week: Date.parse("2026-11-29") / 1000, days: [0, 0, 0, 0, 0, 0, 2] },
  ], "2026-12-09");
  assert.deepEqual(daily, [
    { date: "2026-12-05", stars: 2 },
    { date: "2026-12-06", stars: 5 },
    { date: "2026-12-07", stars: 5 },
    { date: "2026-12-08", stars: 10 },
    { date: "2026-12-09", stars: 10 }
  ]);
});

test("dailyTotals returns no history when all of GitHub's buckets are empty", () => {
  const weeks = [{ week: Date.parse("2026-12-06") / 1000, days: [0, 0, 0, 0, 0, 0, 0] }];
  assert.deepEqual(dailyTotals(weeks, "2026-12-07"), []);
});

test("dailyTotals keeps a GitHub bucket ahead of UTC in today's total", () => {
  const weeks = [{ week: Date.parse("2026-12-06") / 1000, days: [2, 4, 3, 0, 0, 0, 0] }];
  assert.deepEqual(dailyTotals(weeks, "2026-12-07"), [
    { date: "2026-12-06", stars: 2 },
    { date: "2026-12-07", stars: 9 }
  ]);
});

test("applyLiveCount replaces today and carries history forward across missed days", () => {
  const history = [{ date: "2026-12-04", stars: 452 }];
  assert.deepEqual(applyLiveCount(history, 460, "2026-12-04"), [{ date: "2026-12-04", stars: 460 }]);
  assert.deepEqual(applyLiveCount(history, 480, "2026-12-06"), [
    { date: "2026-12-04", stars: 452 },
    { date: "2026-12-05", stars: 452 },
    { date: "2026-12-06", stars: 480 }
  ]);
  assert.deepEqual(history, [{ date: "2026-12-04", stars: 452 }]);
});

test("changeOver reports the gain across the requested number of days", () => {
  const daily = [10, 12, 15, 20].map((stars, index) => ({ date: `2026-12-0${index + 1}`, stars }));
  assert.equal(changeOver(daily, 1), 5);
  assert.equal(changeOver(daily, 7), 10);
});

test("chartGeometry maps the latest point to the right edge on rounded axes", () => {
  const daily = [{ date: "2026-12-01", stars: 0 }, { date: "2026-12-02", stars: 452 }];
  const geometry = chartGeometry(daily, { width: 100, height: 100, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
  assert.equal(geometry.points.at(-1)[0], 100);
  assert.equal(geometry.yTicks.at(-1).value, 500);
  assert.match(geometry.area, / Z$/);
});
