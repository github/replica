export const copyBuildLinkCopy = {
  build: (number: number) => `Build ${number}`,
  copy: (number: number) => `Copy link to Build ${number}`,
  copied: (number: number) => `Link to Build ${number} copied`,
  error: "Could not copy the link. Open the Build and copy its address.",
} as const
