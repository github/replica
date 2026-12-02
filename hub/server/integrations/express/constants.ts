// The `__Host-` prefix stops a sibling Build host from planting a same-named parent-domain cookie
// that would shadow this host's own. Hub accepts only HTTPS or `localhost` preview origins, where
// browsers allow it.
export const previewCookieName = "__Host-replica_preview"
export const sharePreviewCookieName = "__Host-replica_share_preview"
