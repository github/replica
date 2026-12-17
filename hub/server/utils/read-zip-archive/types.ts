export interface ZipArchiveLimits {
  maximumEntries: number
  maximumEntryBytes: (name: string) => number
  maximumTotalBytes: number
}

export interface ZipArchiveEntry {
  name: string
  /** Size recorded in the central directory; `read()` rejects data of any other size. */
  size: number
  read: () => Buffer
}
