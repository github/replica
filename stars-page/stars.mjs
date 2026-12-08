const DAY_MS = 24 * 60 * 60 * 1000;

export function utcDate(value) {
  return new Date(value).toISOString().slice(0, 10);
}

export function pacificDate(value) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(value));
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${date.year}-${date.month}-${date.day}`;
}

export function pacificBaseline(previous, date, count, generatedAt) {
  if (
    previous?.pacificDate === date &&
    Number.isSafeInteger(previous.pacificStartCount) &&
    Number.isFinite(Date.parse(previous.pacificStartAt))
  ) {
    return {
      pacificDate: date,
      pacificStartCount: previous.pacificStartCount,
      pacificStartAt: previous.pacificStartAt
    };
  }
  return { pacificDate: date, pacificStartCount: count, pacificStartAt: generatedAt };
}

export function netChange(currentCount, startCount) {
  return currentCount - startCount;
}

function nextDate(date) {
  return utcDate(Date.parse(`${date}T00:00:00Z`) + DAY_MS);
}

export function dailyTotals(weeks, endDate) {
  const perDay = new Map();
  for (const { week, days } of weeks) {
    for (const [day, count] of days.entries()) {
      if (count === 0) continue;
      const bucketDate = utcDate(week * 1000 + day * DAY_MS);
      // GitHub's day boundaries may differ from UTC; don't plot future dates.
      const date = bucketDate > endDate ? endDate : bucketDate;
      perDay.set(date, (perDay.get(date) ?? 0) + count);
    }
  }
  const [first] = [...perDay.keys()].sort();
  if (!first) return [];
  const daily = [];
  let stars = 0;
  for (let date = first; date <= endDate; date = nextDate(date)) {
    stars += perDay.get(date) ?? 0;
    daily.push({ date, stars });
  }
  return daily;
}

export function applyLiveCount(daily, count, today) {
  const result = daily.map((point) => ({ ...point }));
  if (result.length === 0) return [{ date: today, stars: count }];
  if (today < result.at(-1).date) return result;
  while (result.at(-1).date < today) {
    result.push({ date: nextDate(result.at(-1).date), stars: result.at(-1).stars });
  }
  result.at(-1).stars = count;
  return result;
}

export function changeOver(daily, days) {
  if (daily.length === 0) return 0;
  const start = daily[Math.max(0, daily.length - 1 - days)];
  return daily.at(-1).stars - start.stars;
}

function niceStep(max, targetTicks) {
  const rough = Math.max(1, max / targetTicks);
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((n) => n * power).find((step) => step >= rough);
}

export function chartGeometry(daily, { width, height, padding }) {
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const highest = Math.max(1, ...daily.map((point) => point.stars));
  const step = niceStep(highest, 5);
  const yMax = Math.ceil(highest / step) * step;
  const x = (index) => padding.left + (daily.length <= 1 ? plotWidth : (index / (daily.length - 1)) * plotWidth);
  const y = (stars) => padding.top + plotHeight - (stars / yMax) * plotHeight;
  const points = daily.map((point, index) => [Number(x(index).toFixed(1)), Number(y(point.stars).toFixed(1))]);
  const line = points.map(([px, py], index) => `${index === 0 ? "M" : "L"}${px},${py}`).join(" ");
  const baseline = padding.top + plotHeight;
  const area = points.length === 0 ? "" : `${line} L${points.at(-1)[0]},${baseline} L${points[0][0]},${baseline} Z`;
  const yTicks = [];
  for (let value = 0; value <= yMax; value += step) yTicks.push({ value, y: Number(y(value).toFixed(1)) });
  const labelEvery = Math.max(1, Math.ceil(daily.length / 6));
  const xTicks = daily
    .map((point, index) => ({ date: point.date, x: points[index][0], index }))
    .filter(({ index }) => index % labelEvery === 0);
  return { line, area, points, yTicks, xTicks };
}
