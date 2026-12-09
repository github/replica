import { requestCopy } from "./en"

export async function request<T>(path: string, token: string, options: RequestInit = {}) {
  const route = path.split("?")[0]!
  const method = options.method?.toUpperCase() || "GET"
  let action = requestCopy.actions.get(route) || requestCopy.unknown
  if (route === "/api/improvement-notes" && method !== "GET") action = requestCopy.saveNotes
  if (route === "/api/hub/comments" && method === "POST") action = requestCopy.saveComment
  const comment = /^\/api\/hub\/comments\/\d+(?:\/([^/]+))?/.exec(route)
  if (comment)
    action =
      comment[1] === "replies"
        ? requestCopy.reply
        : comment[1] === "resolution"
          ? requestCopy.resolution
          : comment[1] === "read"
            ? requestCopy.read
            : comment[1] === "reactions"
              ? requestCopy.reaction
              : method === "DELETE"
                ? requestCopy.deleteComment
                : requestCopy.updateComment

  let response: Response
  try {
    const headers = new Headers({
      "Content-Type": "application/json",
      "X-Replica-Canvas-Token": token,
    })
    new Headers(options.headers).forEach((value, name) => headers.set(name, value))
    response = await fetch(path, {
      ...options,
      headers,
    })
  } catch (cause) {
    const timeout =
      cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError")
    throw new Error(`${action} ${timeout ? requestCopy.timeout : requestCopy.connection}`, {
      cause,
    })
  }

  let result: unknown
  try {
    result = await response.json()
  } catch (cause) {
    // A successful write may have completed, so omit the status to mark the outcome as unknown.
    throw Object.assign(
      new Error(
        `${action} ${response.ok ? requestCopy.invalidResponse : requestCopy.http(response.status)}`,
        { cause },
      ),
      response.ok ? {} : { statusCode: response.status },
    )
  }

  if (!response.ok) {
    const details =
      result !== null && typeof result === "object" && !Array.isArray(result) ? result : {}
    const message =
      "error" in details && typeof details.error === "string" ? details.error.trim() : ""
    const generic =
      /^(?:load failed|failed to fetch|fetch failed|network ?error.*|the request failed\.?|the canvas request failed\.?|not found\.?|internal server error\.?)$/i.test(
        message,
      )
    throw Object.assign(
      new Error(!message || generic ? `${action} ${requestCopy.http(response.status)}` : message),
      {
        code: "code" in details ? details.code : undefined,
        statusCode: response.status,
        authorization: "authorization" in details ? details.authorization : undefined,
      },
    )
  }
  return result as T
}
