import type { LabelProps } from "@primer/react"
import type { ReactNode } from "react"

export type HubDataTableRowId = string | number

export type HubDataTableSize = "compact" | "default" | "spacious"

export type HubDataTableSortDirection = "ascending" | "descending"

export interface HubDataTableSort {
  columnId: string
  direction: HubDataTableSortDirection
}

export interface HubDataTableStatus {
  label: string
  variant: NonNullable<LabelProps["variant"]>
}

export interface HubDataTableColumn<Row> {
  id: string
  header: string
  /** The cell's raw value. It drives sorting, the search filter, and the default cell text. */
  value: (row: Row) => string | number | null
  /**
   * `number` right-aligns the column with tabular figures and formats it with `numberFormat`.
   * `status` shows the result of `status` as a Primer Label.
   */
  type?: "text" | "number" | "status"
  numberFormat?: Intl.NumberFormatOptions
  status?: (row: Row) => HubDataTableStatus
  /** Custom cell content. Sorting and filtering still use `value`. */
  renderCell?: (row: Row) => ReactNode
  sortable?: boolean
  /** Names each row for screen readers and selection. Defaults to the first column. */
  rowHeader?: boolean
  /** A CSS grid track, such as `"minmax(10rem, 2fr)"`. */
  width?: string
}

export interface HubDataTableBatchContext<Row> {
  selectedIds: ReadonlySet<HubDataTableRowId>
  selectedRows: readonly Row[]
  clearSelection: () => void
}

export interface HubDataTableEmptyState {
  heading: string
  description?: ReactNode
}

export interface HubDataTableProps<Row> {
  /** The table's heading. It also names the table, its filter, and its pagination. */
  title: string
  description?: ReactNode
  headingLevel?: 2 | 3 | 4 | 5 | 6
  columns: readonly HubDataTableColumn<Row>[]
  rows: readonly Row[]
  getRowId: (row: Row) => HubDataTableRowId
  /** Buttons or menus beside the title, such as "Run flow". */
  actions?: ReactNode
  /** Shows a search field that filters rows by any column's text. */
  searchable?: boolean
  searchPlaceholder?: string
  /** Adds a checkbox to each row and a select-all checkbox to the header. */
  selectable?: boolean
  /** Buttons shown in the batch action bar while rows are selected. */
  batchActions?: (context: HubDataTableBatchContext<Row>) => ReactNode
  /** Adds a disclosure button to each row that reveals this content below it. */
  renderExpandedRow?: (row: Row) => ReactNode
  /** Splits rows into pages of this size. */
  pageSize?: number
  size?: HubDataTableSize
  /** Shades every other row to help eyes track across wide rows. */
  zebra?: boolean
  /** Keeps the column headers visible while the rows scroll. */
  stickyHeader?: boolean
  /** The scroll height for a sticky header, such as `"20rem"`. */
  maxHeight?: string
  defaultSort?: HubDataTableSort
  /** Shows a skeleton while rows load. */
  loading?: boolean
  /** Replaces the rows with an error message. */
  error?: ReactNode
  onRetry?: () => void
  emptyState?: HubDataTableEmptyState
  locale?: string
  className?: string
}
