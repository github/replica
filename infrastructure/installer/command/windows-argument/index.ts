// CreateProcess accepts a native Windows command line, not cmd.exe syntax.
export function quoteWindowsArgument(value: string) {
  return `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, "$&$&")}"`
}
