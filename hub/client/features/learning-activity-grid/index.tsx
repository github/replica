import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react"
import { Heading, SegmentedControl, Text } from "@primer/react"

import type { LearningActivityDay } from "./types"
import "./styles.css"

type ActivityMetric = "commentsAnalyzed" | "commentsTagged" | "suggestions"

const activityMetrics: Array<{ key: ActivityMetric; label: string }> = [
  { key: "commentsAnalyzed", label: "Comments analyzed" },
  { key: "commentsTagged", label: "Comments categorized" },
  { key: "suggestions", label: "Suggestions" },
]

function dayLabel(date: string, options: Intl.DateTimeFormatOptions = { dateStyle: "long" }) {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00.000Z`),
  )
}

function countLabel(value: number, singular: string) {
  return `${value} ${singular}${value === 1 ? "" : "s"}`
}

type CalendarCell = { date: string; day: LearningActivityDay | null }

function runSummary(day: LearningActivityDay) {
  if (day.runState === "none") return "No learning run"
  if (day.runState === "aggregate") return countLabel(day.runs, "learning run")
  const status = day.runState === "failed" ? "failed" : "completed"
  const parts = [
    day.runs ? `${countLabel(day.runs, "learning run")} · Last run ${status}` : `Run ${status}`,
  ]
  if (day.startedBy) parts.push(`Started by ${day.startedBy}`)
  if (day.startedAt) {
    parts.push(
      new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "UTC",
        timeZoneName: "short",
      }).format(new Date(day.startedAt)),
    )
  }
  return parts.join(" · ")
}

function quietDay(date: string): LearningActivityDay {
  return {
    date,
    runState: "none",
    startedAt: null,
    startedBy: null,
    commentsAnalyzed: 0,
    commentsTagged: 0,
    suggestions: 0,
  }
}

function buildCalendarYear(activity: LearningActivityDay[], today: string) {
  const year = today.slice(0, 4)
  const daysByDate = new Map(activity.map((day) => [day.date, day]))
  const cursor = new Date(`${year}-01-01T00:00:00.000Z`)
  cursor.setUTCDate(cursor.getUTCDate() - cursor.getUTCDay())
  const end = new Date(`${year}-12-31T00:00:00.000Z`).getTime()
  const weeks: Array<Array<CalendarCell | null>> = []

  while (cursor.getTime() <= end) {
    weeks.push(
      Array.from({ length: 7 }, () => {
        const date = cursor.toISOString().slice(0, 10)
        cursor.setUTCDate(cursor.getUTCDate() + 1)
        if (!date.startsWith(`${year}-`)) return null
        if (date > today) return { date, day: null }
        return { date, day: daysByDate.get(date) ?? quietDay(date) }
      }),
    )
  }
  return weeks
}

function firstDateOf(week: Array<CalendarCell | null> | undefined) {
  return week?.find((cell) => cell !== null)?.date
}

function monthLabelsByWeek(weeks: Array<Array<CalendarCell | null>>) {
  const labels = weeks.map((week, index) => {
    const firstDate = firstDateOf(week)
    const previousDate = firstDateOf(weeks[index - 1])
    if (!firstDate) return ""
    if (previousDate && firstDate.slice(0, 7) === previousDate.slice(0, 7)) return ""
    return dayLabel(firstDate, { month: "short" })
  })
  return labels.map((label, index) => (label && labels[index + 1] ? "" : label))
}

/** Shows the year's daily activity and the selected day's run summary. */
export function LearningActivityGrid({
  activity,
  today,
}: {
  activity: LearningActivityDay[]
  today: string
}) {
  return <CalendarYear key={today.slice(0, 4)} activity={activity} today={today} />
}

function CalendarYear({ activity, today }: { activity: LearningActivityDay[]; today: string }) {
  const [metric, setMetric] = useState<ActivityMetric>("commentsAnalyzed")
  const weeks = useMemo(() => buildCalendarYear(activity, today), [activity, today])
  const monthLabels = useMemo(() => monthLabelsByWeek(weeks), [weeks])
  const pastDays = weeks.flat().flatMap((cell) => (cell?.day ? [cell.day] : []))
  const maximum = Math.max(1, ...pastDays.map((day) => day[metric]))
  const metricLabel = activityMetrics.find(({ key }) => key === metric)?.label
  const [selectedDate, setSelectedDate] = useState(
    () => pastDays.findLast((day) => day.runState !== "none")?.date ?? today,
  )
  const selectedDay = pastDays.find((day) => day.date === selectedDate) ?? null
  const calendarRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)

  function moveSelectedDate(event: KeyboardEvent<HTMLButtonElement>) {
    const offsets: Record<string, number> = {
      ArrowDown: 1,
      ArrowLeft: -7,
      ArrowRight: 7,
      ArrowUp: -1,
    }
    const offset = offsets[event.key]
    if (offset === undefined) return

    event.preventDefault()
    const next = new Date(`${selectedDate}T00:00:00.000Z`)
    next.setUTCDate(next.getUTCDate() + offset)
    const nextDate = next.toISOString().slice(0, 10)
    if (!nextDate.startsWith(`${today.slice(0, 4)}-`) || nextDate > today) return

    const nextButton = calendarRef.current?.querySelector<HTMLButtonElement>(
      `[data-date="${nextDate}"]`,
    )
    if (!nextButton) return
    setSelectedDate(nextDate)
    nextButton.focus()
  }

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const selectedCell = scroller?.querySelector('[aria-pressed="true"]')
    if (!scroller || !selectedCell) return
    const overflow =
      selectedCell.getBoundingClientRect().right - scroller.getBoundingClientRect().right
    if (overflow > 0) {
      scroller.scrollLeft += overflow + parseFloat(getComputedStyle(scroller).paddingRight)
    }
  }, [])

  return (
    <section className="learning-activity" aria-labelledby="learning-activity-heading">
      <div className="learning-activity__heading">
        <Heading as="h2" variant="small" id="learning-activity-heading">
          Learning activity
        </Heading>
        <Text as="p" size="small" className="primer-text-muted">
          Daily runs in {today.slice(0, 4)} · UTC
        </Text>
      </div>

      <SegmentedControl
        aria-label="Activity measure"
        className="learning-activity__metric-switch"
        fullWidth
        onChange={(index) => {
          const option = activityMetrics[index]
          if (option) setMetric(option.key)
        }}
        size="small"
      >
        {activityMetrics.map(({ key, label }) => (
          <SegmentedControl.Button key={key} selected={metric === key} type="button">
            {label}
          </SegmentedControl.Button>
        ))}
      </SegmentedControl>

      <div className="learning-activity__graph">
        <div className="learning-activity__calendar-scroll" ref={scrollerRef}>
          <div
            className="learning-activity__calendar"
            role="group"
            aria-label={`Daily learning activity for ${today.slice(0, 4)}`}
            ref={calendarRef}
            style={{ "--weeks": weeks.length } as CSSProperties}
          >
            <div className="learning-activity__weekday-labels" aria-hidden="true">
              <span />
              <span />
              <span>Mon</span>
              <span />
              <span>Wed</span>
              <span />
              <span>Fri</span>
              <span />
            </div>
            {weeks.map((week, weekIndex) => (
              <div className="learning-activity__week" key={weekIndex}>
                <span className="learning-activity__month" aria-hidden="true">
                  {monthLabels[weekIndex]}
                </span>
                {week.map((cell, dayIndex) => {
                  if (!cell) {
                    return (
                      <span
                        aria-hidden="true"
                        className="learning-activity__day-empty"
                        key={dayIndex}
                      />
                    )
                  }
                  const { day } = cell
                  if (!day) {
                    return (
                      <span
                        aria-hidden="true"
                        className="learning-activity__day-upcoming"
                        key={cell.date}
                      />
                    )
                  }
                  const value = day[metric]
                  const level = value === 0 ? 0 : Math.min(4, Math.ceil((value / maximum) * 4))
                  const runLabel =
                    day.runState === "aggregate"
                      ? countLabel(day.runs, "run")
                      : day.runState === "none"
                        ? "no run"
                        : `${day.runs ? `${countLabel(day.runs, "run")}; last ` : ""}run ${day.runState}`
                  const accessibleLabel = `${dayLabel(day.date)}, ${metricLabel}: ${value}; ${countLabel(day.commentsAnalyzed, "comment")} analyzed, ${countLabel(day.commentsTagged, "comment")} categorized, ${countLabel(day.suggestions, "suggestion")}, ${runLabel}`
                  return (
                    <button
                      aria-label={accessibleLabel}
                      aria-pressed={selectedDate === day.date}
                      className={`learning-activity__day${
                        day.runState === "failed" ? " learning-activity__day--failed" : ""
                      }`}
                      data-date={day.date}
                      onKeyDown={moveSelectedDate}
                      key={day.date}
                      onClick={() => setSelectedDate(day.date)}
                      tabIndex={selectedDate === day.date ? 0 : -1}
                      style={{ "--activity-level": level / 4 } as CSSProperties}
                      title={accessibleLabel}
                      type="button"
                    />
                  )
                })}
              </div>
            ))}
          </div>
        </div>

        <div className="learning-activity__footer">
          <div className="learning-activity__legend" aria-hidden="true">
            <span>Less</span>
            {[0, 1, 2, 3, 4].map((level) => (
              <span
                className="learning-activity__legend-cell"
                key={level}
                style={{ "--activity-level": level / 4 } as CSSProperties}
              />
            ))}
            <span>More</span>
          </div>
        </div>
      </div>

      {selectedDay ? (
        <div className="learning-activity__run-summary" aria-live="polite">
          <div>
            <Heading as="h3" variant="large">
              {dayLabel(selectedDay.date)}
            </Heading>
            <Text as="p" size="small" className="primer-text-muted">
              {runSummary(selectedDay)}
            </Text>
          </div>
          <dl className="learning-activity__run-metrics">
            {activityMetrics.map(({ key, label }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{selectedDay[key]}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </section>
  )
}
