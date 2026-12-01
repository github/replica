/**
 * Names a Build preview cookie. On a secure origin the `__Host-` prefix stops a sibling Build host
 * from planting a same-named parent-domain cookie that would shadow this host's own.
 */
export function previewCookieName(kind: "preview" | "share", secure: boolean): string {
  const name = kind === "preview" ? "replica_preview" : "replica_share_preview"
  return secure ? `__Host-${name}` : name
}
