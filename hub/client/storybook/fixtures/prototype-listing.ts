import type { PrototypeListing } from "@utils/prototype-listing/types"

import { octocat } from "./users"

export const prototypeListing: PrototypeListing = {
  query: "",
  author: "",
  authorLabel: "All users",
  viewer: { loginLabel: `@${octocat.login}`, name: octocat.name },
  matchingCount: 1,
  page: 1,
  pageCount: 1,
  pagePath: "/repositories/2001",
  authorsPath: "/repositories/2001/prototype_authors",
  path: "/repositories/2001",
  copy: {
    author: "User",
    me: "Me",
    allAuthors: "All users",
    searchAuthors: "Search users",
    moreAuthors: "More",
    firstAuthors: "First users",
    noAuthors: "No matching users",
    loading: "Loading users",
    retry: "Retry",
    authorsFailed: "Hub could not load users. Try again.",
    resultsFailed: "Hub could not load prototypes. Your previous results are still shown.",
    previous: "Previous",
    next: "Next",
    pagination: "Prototype pages",
    shown: "1 shown",
  },
}
