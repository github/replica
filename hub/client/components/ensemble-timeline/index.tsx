import { RelativeTime, Text, Timeline } from "@primer/react"

import type { EnsembleSession } from "@utils/ensemble-session/types"
import { describeEnsembleEvent } from "@utils/describe-ensemble-event"

/** The session's recorded events, oldest first. Every row is a stored event. */
export function EnsembleTimeline({ events }: { events: EnsembleSession["events"] }) {
  return (
    <Timeline aria-label="Session events">
      {events.map((event) => (
        <Timeline.Item key={event.id}>
          <Timeline.Badge>
            <Text aria-hidden="true">{event.sequence}</Text>
          </Timeline.Badge>
          <Timeline.Body>
            {describeEnsembleEvent(event)} <RelativeTime date={new Date(event.createdAt)} />
          </Timeline.Body>
        </Timeline.Item>
      ))}
    </Timeline>
  )
}
