const correction = "Fix the file and push a new commit, or set the start page here."

export const startPageImportErrors = {
  notFile: `Could not import .prototype: use a regular file, not a symbolic link or directory. ${correction}`,
  tooLarge: `Could not import .prototype: keep the file within 4 KiB. ${correction}`,
  invalid: `Could not import .prototype: use a JSON object with a local startPage route, such as {"startPage": "/settings"}. ${correction}`,
}
