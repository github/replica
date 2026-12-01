import { canonicalJson } from "./canonical-json.mjs"
import { feedbackText } from "./records.mjs"
import { stableReviewer } from "./sources/hub-review-comments.mjs"

export function labelingView(episodes, events, principalId, since) {
  const retracted = new Set(
    events.filter((event) => event.type === "retraction").map((event) => event.parentEventId),
  )
  const superseded = new Set(events.map((event) => event.supersedes).filter(Boolean))
  const episodeById = new Map(episodes.map((episode) => [episode.id, episode]))
  function identity(event) {
    const source = episodeById.get(event.episodeId)?.source
    const commentId = event.payload?.commentId
    if (
      source?.kind !== "hub_review_comments" ||
      [source.hubOrigin, source.repositoryId, source.prototypeId, source.threadId, commentId].some(
        (value) => value === undefined,
      )
    )
      return event.id
    return canonicalJson([
      source.hubOrigin,
      source.repositoryId,
      source.prototypeId,
      source.threadId,
      commentId,
    ])
  }
  const active = events.filter((event) => !retracted.has(event.id) && !superseded.has(event.id))
  const annotations = active.filter(
    (event) => event.type === "annotation" && event.payload !== undefined,
  )
  const candidates = active.filter((event) => feedbackText(event) !== null)
  function keyOf(event) {
    return canonicalJson([identity(event), event.at])
  }
  const byId = new Map(candidates.map((event) => [event.id, event]))
  const done = new Set(
    events
      .filter(
        (event) =>
          ["annotation", "no_annotation"].includes(event.type) &&
          event.payload !== undefined &&
          event.actor.id === principalId,
      )
      .map((event) => byId.get(event.parentEventId))
      .filter(Boolean)
      .map(keyOf),
  )
  const latest = new Map()
  for (const event of candidates) {
    const key = identity(event)
    if (!latest.has(key) || latest.get(key) < event.at) latest.set(key, event.at)
  }
  const copies = new Map()
  for (const event of candidates) {
    if (event.at < latest.get(identity(event))) continue
    const key = keyOf(event)
    const previous = copies.get(key)
    const episode = episodeById.get(event.episodeId)
    const stable = stableReviewer(event.actor, episode.scope, episode.source)
    const oldEpisode = previous && episodeById.get(previous.episodeId)
    const oldStable =
      previous && stableReviewer(previous.actor, oldEpisode.scope, oldEpisode.source)
    if (!previous || (stable && !oldStable) || (stable === oldStable && event.id < previous.id))
      copies.set(key, event)
  }
  const comments = [...copies.values()]
  return {
    comments,
    annotations,
    currentEventIds: new Set([
      ...comments.map((event) => event.id),
      ...annotations.map((event) => event.id),
    ]),
    waiting: comments.filter(
      (event) => !done.has(keyOf(event)) && (since === undefined || event.at >= since),
    ),
  }
}
