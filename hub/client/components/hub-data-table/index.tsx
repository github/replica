import { Fragment, useId, useRef, useState } from "react"
import type { ReactNode } from "react"

import {
  ChevronDownIcon,
  ChevronRightIcon,
  SearchIcon,
  SortAscIcon,
  SortDescIcon,
} from "@primer/octicons-react"
import { Banner, Button, IconButton, Label, TextInput, VisuallyHidden } from "@primer/react"
import { Blankslate, Table } from "@primer/react/experimental"

import type {
  HubDataTableColumn,
  HubDataTableProps,
  HubDataTableRowId,
  HubDataTableSort,
  HubDataTableSortDirection,
} from "./types"

import "./styles.css"

const CELL_PADDING = { compact: "condensed", default: "normal", spacious: "spacious" } as const

/**
 * A data table built on Primer React's Table primitives and the data table patterns documented by
 * Carbon Design System: a toolbar with a search filter, sortable columns, row selection with a
 * batch action bar, expandable rows, pagination, and empty, loading, and error states.
 */
export function HubDataTable<Row>({
  title,
  description,
  headingLevel = 3,
  columns,
  rows,
  getRowId,
  actions,
  searchable = false,
  searchPlaceholder = "Filter rows",
  selectable = false,
  batchActions,
  renderExpandedRow,
  pageSize,
  size = "default",
  zebra = false,
  stickyHeader = false,
  maxHeight = "24rem",
  defaultSort,
  loading = false,
  error,
  onRetry,
  emptyState = { heading: "No rows yet" },
  locale,
  className,
}: HubDataTableProps<Row>) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const titleId = `${id}-title`
  const descriptionId = `${id}-description`
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<HubDataTableSort | null>(defaultSort ?? null)
  const [selected, setSelected] = useState<ReadonlySet<HubDataTableRowId>>(new Set())
  const [expanded, setExpanded] = useState<ReadonlySet<HubDataTableRowId>>(new Set())
  const [pageIndex, setPageIndex] = useState(0)
  const [announcement, setAnnouncement] = useState("")
  const selectAllRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const headerColumn = columns.find((column) => column.rowHeader) ?? columns[0]
  const expandable = Boolean(renderExpandedRow)

  function format(column: HubDataTableColumn<Row>, row: Row) {
    const value = column.value(row)
    if (value == null || value === "") return null
    if (typeof value === "number")
      return new Intl.NumberFormat(locale, column.numberFormat).format(value)
    return value
  }

  function text(column: HubDataTableColumn<Row>, row: Row) {
    return column.status?.(row).label ?? format(column, row) ?? ""
  }

  const needle = query.trim().toLocaleLowerCase(locale)
  const filtered = needle
    ? rows.filter((row) =>
        columns.some((column) => text(column, row).toLocaleLowerCase(locale).includes(needle)),
      )
    : rows
  const sortColumn = sort ? columns.find((column) => column.id === sort.columnId) : undefined
  const sorted =
    sortColumn && sort ? sortRows(filtered, sortColumn, sort.direction, locale) : filtered
  const pageCount = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1
  const page = Math.min(pageIndex, pageCount - 1)
  const visible = pageSize ? sorted.slice(page * pageSize, (page + 1) * pageSize) : sorted
  const filteredIds = filtered.map(getRowId)
  const selectedInFilter = filteredIds.filter((rowId) => selected.has(rowId)).length
  const selection =
    selectedInFilter === 0 ? "none" : selectedInFilter === filteredIds.length ? "all" : "some"
  const selectedRows = rows.filter((row) => selected.has(getRowId(row)))
  const columnCount = columns.length + (selectable ? 1 : 0) + (expandable ? 1 : 0)
  const gridTemplateColumns = [
    ...(selectable ? ["auto"] : []),
    ...(expandable ? ["auto"] : []),
    ...columns.map(
      (column) =>
        column.width ??
        (column.type === "text" || !column.type ? "minmax(max-content, 1fr)" : "auto"),
    ),
  ].join(" ")

  function cellId(rowId: HubDataTableRowId) {
    return `${id}-row-${String(rowId).replace(/[^a-zA-Z0-9_-]/g, "_")}`
  }

  function changeQuery(value: string) {
    setQuery(value)
    setPageIndex(0)
    const next = value.trim().toLocaleLowerCase(locale)
    const count = next
      ? rows.filter((row) =>
          columns.some((column) => text(column, row).toLocaleLowerCase(locale).includes(next)),
        ).length
      : rows.length
    setAnnouncement(
      next
        ? `${count} of ${rows.length} rows match “${value.trim()}”`
        : `Showing all ${rows.length} rows`,
    )
  }

  function toggleSort(column: HubDataTableColumn<Row>) {
    // Carbon's cycle: ascending, descending, then back to the original order.
    let next: HubDataTableSort | null
    if (sort?.columnId !== column.id) next = { columnId: column.id, direction: "ascending" }
    else if (sort.direction === "ascending") next = { columnId: column.id, direction: "descending" }
    else next = null
    setSort(next)
    setPageIndex(0)
    setAnnouncement(
      next ? `Sorted by ${column.header}, ${next.direction}` : `${column.header} sort removed`,
    )
  }

  function toggleRow(rowId: HubDataTableRowId) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(rowId)) next.delete(rowId)
      else next.add(rowId)
      return next
    })
  }

  function toggleAll() {
    setSelected((current) => {
      const next = new Set(current)
      if (selection === "all") for (const rowId of filteredIds) next.delete(rowId)
      else for (const rowId of filteredIds) next.add(rowId)
      return next
    })
  }

  function clearSelection() {
    setSelected(new Set())
  }

  function toggleExpanded(rowId: HubDataTableRowId) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(rowId)) next.delete(rowId)
      else next.add(rowId)
      return next
    })
  }

  function renderCell(column: HubDataTableColumn<Row>, row: Row): ReactNode {
    if (column.renderCell) return column.renderCell(row)
    if (column.status) {
      const status = column.status(row)
      return <Label variant={status.variant}>{status.label}</Label>
    }
    const value = format(column, row)
    if (value == null) return <Table.CellPlaceholder>No data</Table.CellPlaceholder>
    return column.type === "number" ? (
      <span className="hub-data-table__number">{value}</span>
    ) : (
      value
    )
  }

  function align(column: HubDataTableColumn<Row>) {
    return column.type === "number" ? "end" : "start"
  }

  const header = (
    <Table.Head>
      <Table.Row>
        {selectable ? (
          <Table.SelectionHeader
            selection={selection}
            disabled={filteredIds.length === 0}
            onToggleSelect={toggleAll}
            checkboxRef={selectAllRef}
            aria-label={`Select all ${filteredIds.length} rows`}
          />
        ) : null}
        {expandable ? (
          <Table.Header scope="col" className="hub-data-table__expand-header">
            <VisuallyHidden>Details</VisuallyHidden>
          </Table.Header>
        ) : null}
        {columns.map((column) => {
          const direction = sort?.columnId === column.id ? sort.direction : undefined

          return (
            <Table.Header
              key={column.id}
              scope="col"
              align={align(column)}
              aria-sort={column.sortable ? (direction ?? "none") : undefined}
            >
              {column.sortable ? (
                <button
                  type="button"
                  className="hub-data-table__sort"
                  data-sorted={direction}
                  onClick={() => toggleSort(column)}
                >
                  {column.header}
                  <SortIcon direction={direction} />
                </button>
              ) : (
                column.header
              )}
            </Table.Header>
          )
        })}
      </Table.Row>
    </Table.Head>
  )

  let content: ReactNode
  if (loading) {
    content = (
      <div className="hub-data-table__scroll">
        <span role="status">
          <VisuallyHidden>Loading {title}</VisuallyHidden>
        </span>
        <Table.Skeleton
          aria-labelledby={titleId}
          cellPadding={CELL_PADDING[size]}
          columns={columns.map((column) => ({ header: column.header, id: column.id }))}
          rows={Math.min(pageSize ?? 5, 8)}
        />
      </div>
    )
  } else if (error) {
    content = (
      <Banner
        className="hub-data-table__error"
        variant="critical"
        title={`${title} could not load`}
        description={error}
        primaryAction={
          onRetry ? (
            <Banner.PrimaryAction onClick={onRetry}>Try again</Banner.PrimaryAction>
          ) : undefined
        }
      />
    )
  } else {
    let body: ReactNode
    if (visible.length === 0) {
      body = (
        <Table.Row>
          <Table.Cell colSpan={columnCount} className="hub-data-table__full-row">
            {rows.length === 0 ? (
              <Blankslate narrow>
                <Blankslate.Heading as={`h${Math.min(headingLevel + 1, 6) as 3 | 4 | 5 | 6}`}>
                  {emptyState.heading}
                </Blankslate.Heading>
                {emptyState.description ? (
                  <Blankslate.Description>{emptyState.description}</Blankslate.Description>
                ) : null}
              </Blankslate>
            ) : (
              <Blankslate narrow>
                <Blankslate.Heading as={`h${Math.min(headingLevel + 1, 6) as 3 | 4 | 5 | 6}`}>
                  No rows match “{query.trim()}”
                </Blankslate.Heading>
                <Blankslate.Description>
                  Try a different word, or clear the filter.
                </Blankslate.Description>
                <Blankslate.PrimaryAction
                  onClick={() => {
                    changeQuery("")
                    searchRef.current?.focus()
                  }}
                >
                  Clear filter
                </Blankslate.PrimaryAction>
              </Blankslate>
            )}
          </Table.Cell>
        </Table.Row>
      )
    } else {
      body = visible.map((row) => {
        const rowId = getRowId(row)
        const isSelected = selected.has(rowId)
        const isExpanded = expanded.has(rowId)
        const headerId = cellId(rowId)
        const detailId = `${headerId}-details`
        const name = headerColumn ? text(headerColumn, row) : String(rowId)

        return (
          <Fragment key={rowId}>
            <Table.Row
              data-selected={isSelected || undefined}
              data-expanded={isExpanded || undefined}
            >
              {selectable ? (
                <Table.RowSelection
                  selected={isSelected}
                  onToggleSelect={() => toggleRow(rowId)}
                  aria-labelledby={headerId}
                />
              ) : null}
              {expandable ? (
                <Table.Cell className="hub-data-table__expand-cell">
                  <IconButton
                    size="small"
                    variant="invisible"
                    icon={isExpanded ? ChevronDownIcon : ChevronRightIcon}
                    aria-label={`Details for ${name}`}
                    aria-expanded={isExpanded}
                    aria-controls={isExpanded ? detailId : undefined}
                    onClick={() => toggleExpanded(rowId)}
                  />
                </Table.Cell>
              ) : null}
              {columns.map((column) =>
                column === headerColumn ? (
                  <Table.Cell key={column.id} scope="row" id={headerId} align={align(column)}>
                    {renderCell(column, row)}
                  </Table.Cell>
                ) : (
                  <Table.Cell key={column.id} align={align(column)}>
                    {renderCell(column, row)}
                  </Table.Cell>
                ),
              )}
            </Table.Row>
            {isExpanded && renderExpandedRow ? (
              <Table.Row className="hub-data-table__detail-row">
                <Table.Cell
                  id={detailId}
                  colSpan={columnCount}
                  className="hub-data-table__full-row hub-data-table__detail"
                >
                  {renderExpandedRow(row)}
                </Table.Cell>
              </Table.Row>
            ) : null}
          </Fragment>
        )
      })
    }

    content = (
      // Primer wraps the table in a scrollable region named by the title when it overflows.
      <div className="hub-data-table__scroll">
        <Table
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          cellPadding={CELL_PADDING[size]}
          gridTemplateColumns={gridTemplateColumns}
        >
          {header}
          <Table.Body>{body}</Table.Body>
        </Table>
      </div>
    )
  }

  const showToolbar = !loading && !error && (searchable || selectable)
  const batchActive = selectable && selected.size > 0

  return (
    <div
      aria-busy={loading || undefined}
      className={[
        "hub-data-table",
        `hub-data-table--${size}`,
        zebra ? "hub-data-table--zebra" : "",
        stickyHeader ? "hub-data-table--sticky" : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={stickyHeader ? { ["--hub-data-table-max-height" as string]: maxHeight } : undefined}
    >
      <Table.Container>
        <Table.Title as={`h${headingLevel}`} id={titleId}>
          {title}
        </Table.Title>
        {actions ? <Table.Actions>{actions}</Table.Actions> : null}
        {description ? (
          <Table.Subtitle as="p" id={descriptionId}>
            {description}
          </Table.Subtitle>
        ) : null}
        {showToolbar ? (
          <div className="hub-data-table__toolbar" data-batch-active={batchActive || undefined}>
            {selectable ? (
              <Table.BulkActions
                className="hub-data-table__batch"
                selectedCount={selected.size}
                aria-label={`${title} batch actions`}
                getSelectedCountLabel={(count) =>
                  `${count} ${count === 1 ? "row" : "rows"} selected`
                }
                onFocusReturn={() => selectAllRef.current?.focus()}
              >
                {batchActions?.({ selectedIds: selected, selectedRows, clearSelection })}
                <Button variant="invisible" onClick={clearSelection}>
                  Cancel
                </Button>
              </Table.BulkActions>
            ) : null}
            {searchable && !batchActive ? (
              <TextInput
                ref={searchRef}
                type="search"
                className="hub-data-table__search"
                leadingVisual={SearchIcon}
                aria-label={`Filter ${title}`}
                placeholder={searchPlaceholder}
                value={query}
                onChange={(event) => changeQuery(event.target.value)}
              />
            ) : null}
          </div>
        ) : null}
        {content}
        {pageSize && !loading && !error && sorted.length > pageSize ? (
          <Table.Pagination
            key={`${needle}|${sort?.columnId ?? ""}|${sort?.direction ?? ""}`}
            aria-label={`${title} pages`}
            pageSize={pageSize}
            totalCount={sorted.length}
            defaultPageIndex={page}
            onChange={({ pageIndex: next }) => setPageIndex(next)}
          />
        ) : null}
      </Table.Container>
      <span role="status" className="hub-data-table__status">
        <VisuallyHidden>{announcement}</VisuallyHidden>
      </span>
    </div>
  )
}

function SortIcon({ direction }: { direction: HubDataTableSortDirection | undefined }) {
  const Icon = direction === "descending" ? SortDescIcon : SortAscIcon
  return <Icon className="hub-data-table__sort-icon" size={16} aria-hidden="true" />
}

function sortRows<Row>(
  rows: readonly Row[],
  column: HubDataTableColumn<Row>,
  direction: HubDataTableSortDirection,
  locale: string | undefined,
) {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" })
  const factor = direction === "ascending" ? 1 : -1

  return [...rows].sort((a, b) => {
    const left = column.value(a)
    const right = column.value(b)
    // Missing values sort last in both directions.
    if (left == null || left === "") return right == null || right === "" ? 0 : 1
    if (right == null || right === "") return -1
    if (typeof left === "number" && typeof right === "number") return (left - right) * factor
    return collator.compare(String(left), String(right)) * factor
  })
}
