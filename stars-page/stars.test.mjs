import assert from "node:assert/strict";
import { test } from "node:test";
import { applyLiveCount, changeOver, chartGeometry, dailyTotals } from "./stars.mjs";

test("dailyTotals fills quiet days with running UTC totals through the end date", () => {
  const daily = dailyTotals(["2026-12-02T23:59:00Z", "2026-12-01T10:00:00Z", "2026-12-03T00:01:00Z"], "2026-12-05");
  assert.deepEqual(daily, [
    { date: "2026-12-01", stars: 1 },
    { date: "2026-12-02", stars: 2 },
    { date: "2026-12-03", stars: 3 },
    { date: "2026-12-04", stars: 3 },
    { date: "2026-12-05", stars: 3 }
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
