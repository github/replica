export type Props = {
  enabled: boolean
  scope: string | null
  token: string
  refresh: (localOnly: boolean) => void
  deny: () => void
}
