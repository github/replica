import { lookup } from "node:dns/promises"

export async function resolvePreviewUpstream(value: string) {
  const upstream = URL.parse(value)
  if (
    !upstream ||
    !["http:", "https:"].includes(upstream.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(upstream.hostname) ||
    upstream.username ||
    upstream.password
  )
    throw new Error("Replica preview requires an unauthenticated loopback prototype URL.")

  const hostname = upstream.hostname.replace(/^\[|\]$/g, "")
  const addresses = await lookup(hostname, { all: true })
  if (
    !addresses.length ||
    addresses.some(({ address }) => address !== "127.0.0.1" && address !== "::1")
  )
    throw new Error("The prototype host must resolve only to loopback.")
  return { upstream, hostname, addresses }
}
