import { Button, Heading } from "@primer/react"
import { useEffect, useState } from "react"

import { HubAlert } from "@components/hub-alert"

import { copy } from "./en"
import type { ServerConnection, ServerDiscovery, ServerStatus } from "./types"
import "./styles.css"

type Props = {
  connection: ServerConnection
  onConnected: () => void
}
type Discovery =
  | {
      kind: "scanning"
    }
  | {
      kind: "ready"
      data: ServerDiscovery
    }
  | {
      kind: "failed"
      message: string
    }
type Operation =
  | {
      kind: "connect"
      url: string
    }
  | {
      kind: "start"
      script: string
    }
export function CanvasServerConnection({ connection, onConnected }: Props) {
  const [discovery, setDiscovery] = useState<Discovery>({ kind: "scanning" })
  const [scanRevision, setScanRevision] = useState(0)
  const [operation, setOperation] = useState<Operation | null>(null)
  const [operationError, setOperationError] = useState("")
  const [status, setStatus] = useState<ServerStatus | null>(null)
  const [statusError, setStatusError] = useState("")
  const data = discovery.kind === "ready" ? discovery.data : null
  const development = data?.servers.length === 0 ? data.development : undefined
  const scripts = development?.scripts ?? []
  const script = scripts[0]
  const busy = operation !== null || discovery.kind === "scanning"
  const output = status?.startup?.output
  const warnings = new Set([status?.message ?? "", ...(data?.warnings ?? [])])
  warnings.delete("")
  useEffect(() => {
    const controller = new AbortController()
    async function scan() {
      try {
        const result = await connection.scan(controller.signal)
        if (!controller.signal.aborted) setDiscovery({ kind: "ready", data: result })
      } catch (error) {
        if (!controller.signal.aborted)
          setDiscovery({ kind: "failed", message: errorMessage(error) })
      }
    }
    void scan()
    return () => controller.abort()
  }, [connection, scanRevision])
  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    async function readStatus() {
      try {
        const result = await connection.status(controller.signal)
        if (!controller.signal.aborted) {
          setStatus(result)
          setStatusError("")
        }
      } catch (error) {
        if (!controller.signal.aborted) setStatusError(errorMessage(error))
      }
      if (!controller.signal.aborted && operation?.kind === "start")
        timer = window.setTimeout(() => void readStatus(), 1000)
    }
    void readStatus()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [connection, operation, scanRevision])
  function rescan() {
    setDiscovery({ kind: "scanning" })
    setOperationError("")
    setScanRevision((current) => current + 1)
  }
  async function connect(next: Operation) {
    if (busy) return
    setOperation(next)
    setOperationError("")
    try {
      if (next.kind === "start") await connection.start(next.script)
      else await connection.connect(next.url)
      onConnected()
    } catch (error) {
      setOperationError(errorMessage(error))
    } finally {
      setOperation(null)
    }
  }
  let message = ""
  if (operation?.kind === "start")
    message = (status?.startup?.starting && status.startup.message) || copy.starting
  else if (operation?.kind === "connect") message = copy.connecting
  else if (discovery.kind === "scanning") message = copy.scanning
  else if (data?.servers.length) message = copy.choose
  else if (data) message = script ? copy.ready : copy.empty
  return (
    <section className="canvas-server-connection" aria-labelledby="canvas-server-heading">
      <Heading as="h1" id="canvas-server-heading" variant="small">
        {copy.heading}
      </Heading>
      <p role="status">{message}</p>

      {discovery.kind === "failed" ? (
        <HubAlert
          variant="critical"
          layout="compact"
          title={discovery.message}
          description={copy.explicitUrl}
        />
      ) : null}
      {[...warnings].map((warning) => (
        <HubAlert key={warning} variant="warning" layout="compact" title={warning} />
      ))}
      {statusError ? <HubAlert variant="critical" layout="compact" title={statusError} /> : null}
      {operationError ? (
        <HubAlert variant="critical" layout="compact" title={operationError} />
      ) : null}

      {data?.servers.length ? (
        <ul className="canvas-server-connection__servers" aria-label={copy.servers}>
          {data.servers.map(({ url, command, pid }) => {
            const displayUrl = new URL(url)
            if (displayUrl.hostname === "127.0.0.1" || displayUrl.hostname === "[::1]")
              displayUrl.hostname = "localhost"
            return (
              <li key={url}>
                <span title={url}>
                  {displayUrl.href} — {command} (PID {pid})
                </span>
                <Button
                  type="button"
                  size="small"
                  aria-label={copy.connectTo(displayUrl.href)}
                  disabled={busy}
                  onClick={() => void connect({ kind: "connect", url })}
                  variant="default"
                >
                  {copy.connect}
                </Button>
              </li>
            )
          })}
        </ul>
      ) : null}

      {development?.message ? (
        scripts.length ? (
          <p>{development.message}</p>
        ) : (
          <HubAlert variant="warning" layout="compact" title={development.message} />
        )
      ) : null}
      {script && scripts.length === 1 ? (
        <div className="canvas-server-connection__actions">
          <code>{script.invocation}</code>
          <Button
            type="button"
            size="small"
            variant="primary"
            aria-label={copy.startScript(script.invocation)}
            disabled={busy}
            onClick={() => void connect({ kind: "start", script: script.id })}
          >
            {copy.start}
          </Button>
        </div>
      ) : null}
      {scripts.length > 1 ? (
        <ul className="canvas-server-connection__scripts" aria-label={copy.scripts}>
          {scripts.map(({ id, invocation }) => (
            <li key={id}>
              <code>{invocation}</code>
              <Button
                type="button"
                size="small"
                variant="default"
                aria-label={copy.startScript(invocation)}
                disabled={busy}
                onClick={() => void connect({ kind: "start", script: id })}
              >
                {copy.start}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="canvas-server-connection__actions">
        <Button type="button" size="small" disabled={busy} onClick={rescan} variant="default">
          {copy.scan}
        </Button>
      </div>
      {output ? (
        <pre className="canvas-server-connection__output" aria-label={copy.output}>
          <code>{output}</code>
        </pre>
      ) : null}
    </section>
  )
}
function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
