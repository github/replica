# DataGridWithFilters

`DataGridWithFilters` is a customizable table component for tabular data. It supports sorting, filtering, pagination, and selection.

## Features

- Customizable columns: define the structure and appearance of each column.
- Pagination: built-in pagination controls for large datasets.
- Sorting: sort on one or multiple columns.
- Search: find data with the built-in search.
- Column filtering: apply filters to narrow the displayed data.
- Row selection: select single or multiple rows.
- Loading state: show a loading indicator while data is fetched or processed.
- Empty states: customize messages for empty data.
- Accessibility: built following accessibility best practices.

## Controlled and uncontrolled modes

DataGridWithFilters features support both controlled and uncontrolled modes. In controlled mode, the parent component manages the state of features like sorting, filtering, and pagination. In uncontrolled mode, the DataGridWithFilters component manages its own state internally.

### Pagination

When using controlled pagination (parent manages the pagination state), **all other features** must also be controlled. Without knowing the total number of items, DataGridWithFilters cannot accurately manage other features like sorting and filtering internally, so the parent component must handle these as well.

### Sorting

Sorting can only be controlled when pagination is also controlled. Use `paginationOptions.onSortChange` prop to manage sorting state externally.

### Search

Search can be controlled independently of pagination, though this is not recommended. Use `onSearch` prop to manage search state externally.

### Filtering

Column filtering can be controlled independently of pagination, though this is not recommended. Use `onFilterChange` prop on the column filter options to manage filtering state externally.

## Loading, empty, and no results states

DataGridWithFilters has customizable loading, empty, and no results states.

### Loading state

When `isLoading` is true, a loading spinner is displayed instead of the table. The loading message can be customized using the `loadingMessage` prop.

### Empty state

When the items array is empty and there are no active search or filters, DataGridWithFilters displays an empty state. This can be customized using the `emptyState` prop, which accepts an object with `title` and `description` properties.

### No results state

When the items array is empty due to active search or filters, DataGridWithFilters displays a no results state. This can be customized using the `noResultsState` prop, which also accepts an object with `title` and `description` properties.

**If you prefilter data before passing it to DataGridWithFilters, the grid shows `emptyState` whenever the prefiltered data is empty. It shows `noResultsState` whenever the prefiltered data is not empty but the applied filters or search query match no items.**
