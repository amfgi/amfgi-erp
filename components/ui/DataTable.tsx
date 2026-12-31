'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import DirectoryListPagination from '@/components/ui/DirectoryListPagination';
import { openOnDoubleClick, RowActionsCell, RowActionsHead, type RowActionList } from '@/components/ui/RowActions';
import { ListTable, TuckedCells } from '@/components/ui/ListTable';
import { LIST_PAGE_SIZE_OPTIONS } from '@/lib/pagination/serverList';
import { fuzzyMatch } from '@/lib/utils/fuzzyMatch';
import { TableSkeleton } from './skeleton/TableSkeleton';

export interface Column<T> {
  key: string;
  header: string;
  render?: (row: T) => ReactNode;
  sortable?: boolean;
  className?: string;
  hiddenByDefault?: boolean;
  /** This column names the row on a phone card, when it is not the first one. */
  title?: boolean;
  /** Moves under the first column when the list is narrower than about 920px (medium) or 1120px (wide). */
  tuck?: 'medium' | 'wide';
}

const TUCK_CLASS = { medium: 'list-tuck', wide: 'list-tuck-wide' };

function cellContent<T>(column: Column<T>, row: T): ReactNode {
  return column.render ? column.render(row) : String((row as Record<string, unknown>)[column.key] ?? '-');
}

type PersistedColumnState = {
  order: string[];
  visible: Record<string, boolean>;
};

interface DataTableProps<T extends { id: string }> {
  columns: Column<T>[];
  data: T[];
  loading?: boolean;
  emptyText?: string;
  searchKeys?: (keyof T)[];
  fuzzySearch?: boolean;
  enableSearchOptions?: boolean;
  enableColumnDisplayOptions?: boolean;
  preferenceKey?: string;
  initialPageSize?: number;
  pageSizeOptions?: number[];
  onRowContextMenu?: (row: T, e: React.MouseEvent) => void;
  onRowDoubleClick?: (row: T, e: React.MouseEvent) => void;
  onRowClick?: (row: T, e: React.MouseEvent) => void;
  /** Buttons at the right end of each row. */
  rowActions?: (row: T) => RowActionList;
  /** Puts the row buttons in a three-dot menu even when there are only one or two. */
  rowActionsMenu?: boolean;
  /** Tick boxes in front of the rows. The page keeps what is ticked, so it can stay ticked on another page of the list. */
  selection?: {
    isSelected: (row: T) => boolean;
    onChange: (rows: T[], selected: boolean) => void;
    rowLabel: (row: T) => string;
  };
  selectedRowId?: string | null;
  /** When set, rows are server-paginated; built-in search and client pagination are disabled. */
  serverPagination?: {
    page: number;
    pageSize: number;
    total: number;
    pageSizeOptions?: readonly number[];
    onPageChange: (page: number) => void;
    onPageSizeChange: (pageSize: number) => void;
  };
  /** When set with serverPagination, sorting is applied on the server (no client reorder). */
  serverSort?: {
    sortKey: string | null;
    sortDir: 'asc' | 'desc';
    onSortChange: (sortKey: string, sortDir: 'asc' | 'desc') => void;
  };
}

function normalizeSearchValue(value: unknown) {
  if (value === null || value === undefined) {
    return '';
  }

  if (value instanceof Date) {
    return value.toISOString().toLowerCase();
  }

  return String(value).trim().toLowerCase();
}

function buildDefaultColumnState<T>(columns: Column<T>[]): PersistedColumnState {
  return {
    order: columns.map((column) => column.key),
    visible: Object.fromEntries(
      columns.map((column) => [column.key, column.hiddenByDefault ? false : true])
    ),
  };
}

function mergeColumnState<T>(
  columns: Column<T>[],
  stored: Partial<PersistedColumnState> | null | undefined
): PersistedColumnState {
  const defaults = buildDefaultColumnState(columns);
  const knownKeys = new Set(columns.map((column) => column.key));
  const safeOrder = (stored?.order ?? defaults.order).filter((key) => knownKeys.has(key));
  const missing = defaults.order.filter((key) => !safeOrder.includes(key));

  return {
    order: [...safeOrder, ...missing],
    visible: { ...defaults.visible, ...(stored?.visible ?? {}) },
  };
}

function getLocalPreferenceStorageKey(preferenceKey: string, columnSignature: string) {
  return `datatable:${preferenceKey}:${columnSignature}`;
}

function readLocalPreference(storageKey: string) {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as Partial<PersistedColumnState>;
  } catch {
    return null;
  }
}

function writeLocalPreference(storageKey: string, state: PersistedColumnState) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Ignore local persistence failures.
  }
}

export default function DataTable<T extends { id: string }>({
  columns,
  data,
  loading,
  emptyText = 'No records found.',
  searchKeys = [],
  fuzzySearch = false,
  enableSearchOptions = false,
  enableColumnDisplayOptions = false,
  preferenceKey,
  initialPageSize = 0,
  pageSizeOptions = [25, 50, 100],
  onRowContextMenu,
  onRowDoubleClick,
  onRowClick,
  rowActions,
  rowActionsMenu,
  selection,
  selectedRowId,
  serverPagination,
  serverSort,
}: DataTableProps<T>) {
  const [search, setSearch] = useState('');
  const [clientSortKey, setClientSortKey] = useState<string | null>(null);
  const [clientSortDir, setClientSortDir] = useState<'asc' | 'desc'>('asc');
  const activeSortKey = serverSort?.sortKey ?? clientSortKey;
  const activeSortDir = serverSort?.sortDir ?? clientSortDir;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [searchScope, setSearchScope] = useState<string>('all');
  const [searchMode, setSearchMode] = useState<'contains' | 'fuzzy' | 'exact'>(
    fuzzySearch ? 'fuzzy' : 'contains'
  );
  const [columnState, setColumnState] = useState<PersistedColumnState>(() =>
    buildDefaultColumnState(columns)
  );
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const loadedPreferenceKeyRef = useRef<string | null>(null);
  const columnSignature = useMemo(
    () =>
      columns
        .map((column) => `${column.key}:${column.hiddenByDefault ? 'hidden' : 'visible'}`)
        .join('|'),
    [columns]
  );
  const localPreferenceStorageKey = useMemo(
    () => (preferenceKey ? getLocalPreferenceStorageKey(preferenceKey, columnSignature) : null),
    [columnSignature, preferenceKey]
  );

  const searchOptions = useMemo(
    () =>
      searchKeys.map((key) => {
        const column = columns.find((item) => item.key === String(key));
        return {
          key: String(key),
          label: column?.header ?? String(key),
        };
      }),
    [columns, searchKeys]
  );

  const orderedColumns = useMemo(() => {
    const columnsByKey = new Map(columns.map((column) => [column.key, column]));
    return columnState.order
      .map((key) => columnsByKey.get(key))
      .filter(Boolean) as Column<T>[];
  }, [columnState.order, columns]);

  const activeSearchKeys = useMemo(() => {
    if (searchScope === 'all') {
      return searchKeys;
    }
    return searchKeys.filter((key) => String(key) === searchScope);
  }, [searchKeys, searchScope]);

  const visibleColumns = useMemo(() => {
    const filteredColumns = orderedColumns.filter((column) => columnState.visible[column.key] !== false);
    return filteredColumns.length > 0 ? filteredColumns : orderedColumns.slice(0, 1);
  }, [columnState.visible, orderedColumns]);

  useEffect(() => {
    if (!preferenceKey) {
      setColumnState((current) => mergeColumnState(columns, current));
      setPreferencesLoaded(true);
      loadedPreferenceKeyRef.current = null;
      return;
    }

    setPreferencesLoaded(false);

    const controller = new AbortController();
    const targetPreferenceKey = preferenceKey;

    void (async () => {
      try {
        const response = await fetch(`/api/me/table-preferences/${encodeURIComponent(targetPreferenceKey)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error('Failed to load table preferences');
        }

        const payload = (await response.json()) as {
          data?: Partial<PersistedColumnState> | null;
        };

        if (controller.signal.aborted) {
          return;
        }

        const nextState = mergeColumnState(columns, payload.data);
        setColumnState(nextState);
        if (localPreferenceStorageKey) {
          writeLocalPreference(localPreferenceStorageKey, nextState);
        }
        loadedPreferenceKeyRef.current = targetPreferenceKey;
        setPreferencesLoaded(true);
      } catch {
        if (controller.signal.aborted) {
          return;
        }

        const fallbackState = localPreferenceStorageKey
          ? mergeColumnState(columns, readLocalPreference(localPreferenceStorageKey))
          : buildDefaultColumnState(columns);
        setColumnState(fallbackState);
        loadedPreferenceKeyRef.current = targetPreferenceKey;
        setPreferencesLoaded(true);
      }
    })();

    return () => controller.abort();
  }, [columnSignature, columns, localPreferenceStorageKey, preferenceKey]);

  useEffect(() => {
    if (!preferenceKey || !preferencesLoaded || loadedPreferenceKeyRef.current !== preferenceKey) {
      return;
    }

    setColumnState((current) => mergeColumnState(columns, current));
  }, [columnSignature, columns, preferenceKey, preferencesLoaded]);

  useEffect(() => {
    if (!preferenceKey) {
      return;
    }

    if (!preferencesLoaded || loadedPreferenceKeyRef.current !== preferenceKey) {
      return;
    }

    if (localPreferenceStorageKey) {
      writeLocalPreference(localPreferenceStorageKey, columnState);
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      void fetch(`/api/me/table-preferences/${encodeURIComponent(preferenceKey)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(columnState),
        signal: controller.signal,
      })
        .then(() => {
          // Database-backed persistence is best-effort; local storage already has the latest state.
        })
        .catch(() => {
          // Local storage already has the latest state.
        });
    }, 300);

    return () => {
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [columnState, localPreferenceStorageKey, preferenceKey, preferencesLoaded]);

  useEffect(() => {
    if (searchMode === 'fuzzy' && !fuzzySearch) {
      setSearchMode('contains');
    }
  }, [fuzzySearch, searchMode]);

  useEffect(() => {
    if (searchScope !== 'all' && !searchOptions.some((option) => option.key === searchScope)) {
      setSearchScope('all');
    }
  }, [searchOptions, searchScope]);

  const filtered = useMemo(() => {
    if (serverPagination) return data;
    if (!search || activeSearchKeys.length === 0) return data;

    const q = normalizeSearchValue(search);
    if (!q) return data;

    if (searchMode === 'exact') {
      return data.filter((row) =>
        activeSearchKeys.some((key) => normalizeSearchValue(row[key]) === q)
      );
    }

    if (searchMode === 'fuzzy' && fuzzySearch) {
      return data
        .map((row) => {
          const searchable = activeSearchKeys
            .map((key) => normalizeSearchValue(row[key]))
            .filter(Boolean)
            .join(' ');
          return { row, score: fuzzyMatch(q, searchable) };
        })
        .filter(({ score }) => score >= 0.3)
        .sort((a, b) => b.score - a.score)
        .map(({ row }) => row);
    }

    return data.filter((row) =>
      activeSearchKeys.some((key) => normalizeSearchValue(row[key]).includes(q))
    );
  }, [activeSearchKeys, data, fuzzySearch, search, searchMode, serverPagination]);

  const sorted = useMemo(() => {
    if (serverSort || !activeSortKey) return filtered;
    return [...filtered].sort((a, b) => {
      const av = (a as Record<string, unknown>)[activeSortKey];
      const bv = (b as Record<string, unknown>)[activeSortKey];
      const cmp = String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true });
      return activeSortDir === 'asc' ? cmp : -cmp;
    });
  }, [activeSortDir, activeSortKey, filtered, serverSort]);

  const totalPages = useMemo(() => {
    if (!pageSize || pageSize <= 0) return 1;
    return Math.max(1, Math.ceil(sorted.length / pageSize));
  }, [pageSize, sorted.length]);

  const paged = useMemo(() => {
    if (serverPagination) return sorted;
    if (!pageSize || pageSize <= 0) return sorted;
    const start = (page - 1) * pageSize;
    return sorted.slice(start, start + pageSize);
  }, [page, pageSize, serverPagination, sorted]);

  const columnCount = visibleColumns.length + (rowActions ? 1 : 0) + (selection ? 1 : 0);
  const allSelected = Boolean(selection && paged.length > 0 && paged.every(selection.isSelected));

  const serverTotalPages = serverPagination
    ? Math.max(1, Math.ceil(serverPagination.total / serverPagination.pageSize))
    : 1;
  const serverPageStart = serverPagination ? (serverPagination.page - 1) * serverPagination.pageSize : 0;

  useEffect(() => {
    setPage(1);
  }, [pageSize, search, searchMode, searchScope, activeSortDir, activeSortKey]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const handleSort = (key: string) => {
    if (serverSort) {
      if (serverSort.sortKey === key) {
        serverSort.onSortChange(key, serverSort.sortDir === 'asc' ? 'desc' : 'asc');
        return;
      }
      serverSort.onSortChange(key, 'asc');
      return;
    }

    if (clientSortKey === key) {
      setClientSortDir((current) => (current === 'asc' ? 'desc' : 'asc'));
      return;
    }

    setClientSortKey(key);
    setClientSortDir('asc');
  };

  const toggleColumnVisibility = (key: string) => {
    setColumnState((current) => {
      const visibleCount = current.order.filter((columnKey) => current.visible[columnKey] !== false).length;
      const currentlyVisible = current.visible[key] !== false;

      if (currentlyVisible && visibleCount === 1) {
        return current;
      }

      return {
        ...current,
        visible: {
          ...current.visible,
          [key]: !currentlyVisible,
        },
      };
    });
  };

  const moveColumn = (key: string, direction: -1 | 1) => {
    setColumnState((current) => {
      const index = current.order.indexOf(key);
      const targetIndex = index + direction;

      if (index < 0 || targetIndex < 0 || targetIndex >= current.order.length) {
        return current;
      }

      const nextOrder = [...current.order];
      [nextOrder[index], nextOrder[targetIndex]] = [nextOrder[targetIndex], nextOrder[index]];
      return {
        ...current,
        order: nextOrder,
      };
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {(searchKeys.length > 0 && !serverPagination) || enableColumnDisplayOptions ? (
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          {searchKeys.length > 0 && !serverPagination ? (
          <div className="flex-1 space-y-3">
            <div className="relative">
              <svg
                className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-400"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              <input
                type="text"
                placeholder="Search..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-4 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder-slate-500"
              />
            </div>

            {enableSearchOptions ? (
              <div className="flex flex-wrap gap-2">
                <select
                  value={searchScope}
                  onChange={(e) => setSearchScope(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="all">All fields</option>
                  {searchOptions.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>

                <select
                  value={searchMode}
                  onChange={(e) => setSearchMode(e.target.value as 'contains' | 'fuzzy' | 'exact')}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="contains">Contains search</option>
                  {fuzzySearch ? <option value="fuzzy">Fuzzy search</option> : null}
                  <option value="exact">Exact match (case-insensitive)</option>
                </select>
              </div>
            ) : null}
          </div>
          ) : (
            <div className="flex-1" aria-hidden />
          )}

          {enableColumnDisplayOptions ? (
            <details className="group relative">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:text-white">
                Columns
                <svg
                  className="h-4 w-4 transition-transform group-open:rotate-180"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </summary>
              <div className="absolute right-0 z-10 mt-2 max-h-96 min-w-[320px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                <div className="px-2 pb-2">
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                    Visible columns
                  </p>
                  <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                    Saved to your account for this company.
                  </p>
                </div>
                <div className="space-y-1">
                  {orderedColumns.map((column, index) => {
                    const checked = columnState.visible[column.key] !== false;
                    const visibleCount = orderedColumns.filter(
                      (item) => columnState.visible[item.key] !== false
                    ).length;
                    const disableToggle = checked && visibleCount === 1;

                    return (
                      <div
                        key={column.key}
                        className="rounded-lg px-2 py-2 text-sm text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/70"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <label className="flex min-w-0 items-start gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disableToggle}
                              onChange={() => toggleColumnVisibility(column.key)}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600"
                            />
                            <span className="min-w-0">
                              <span className="block">{column.header}</span>
                              <span className="block text-xs text-slate-400 dark:text-slate-500">{column.key}</span>
                            </span>
                          </label>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => moveColumn(column.key, -1)}
                              disabled={index === 0}
                              className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
                            >
                              Left
                            </button>
                            <button
                              type="button"
                              onClick={() => moveColumn(column.key, 1)}
                              disabled={index === orderedColumns.length - 1}
                              className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
                            >
                              Right
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </details>
          ) : null}
        </div>
      ) : null}

      <ListTable cards={visibleColumns.length > 1} className="rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900/40">
        <table className="w-full text-sm text-slate-700 dark:text-slate-300">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/90 dark:border-slate-700 dark:bg-slate-800/80">
              {selection ? (
                <th data-list-aside="" className="w-10 py-3 pl-4 pr-0 text-left">
                  <input
                    type="checkbox"
                    aria-label="Select all on this page"
                    checked={allSelected}
                    disabled={paged.length === 0}
                    onChange={(event) => selection.onChange(paged, event.target.checked)}
                    className="size-4 cursor-pointer align-middle accent-emerald-600"
                  />
                </th>
              ) : null}
              {visibleColumns.map((col, index) => (
                <th
                  key={col.key}
                  data-sort={col.sortable ? '' : undefined}
                  data-list-title={col.title ? '' : undefined}
                  className={`px-4 py-3 text-left font-medium text-slate-500 dark:text-slate-400 ${
                    col.sortable
                      ? 'cursor-pointer select-none hover:text-slate-900 dark:hover:text-white'
                      : ''
                  } ${index > 0 && col.tuck ? TUCK_CLASS[col.tuck] : ''} ${col.className ?? ''}`}
                  onClick={() => col.sortable && handleSort(col.key)}
                >
                  <span className="flex items-center gap-1">
                    {col.header}
                    {col.sortable && activeSortKey === col.key ? (
                      <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d={activeSortDir === 'asc' ? 'M5 15l7-7 7 7' : 'M19 9l-7 7-7-7'}
                        />
                      </svg>
                    ) : null}
                  </span>
                </th>
              ))}
              {rowActions ? <RowActionsHead /> : null}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <TableSkeleton rows={5} columns={columnCount} />
            ) : sorted.length === 0 ? (
              <tr>
                <td colSpan={columnCount} className="py-12 text-center text-slate-500 dark:text-slate-500">
                  {emptyText}
                </td>
              </tr>
            ) : (
              paged.map((row) => {
                const isSelected = selectedRowId === row.id;
                const rowInteractive = !!(onRowContextMenu || onRowDoubleClick || onRowClick);

                return (
                  <tr
                    key={row.id}
                    className={`border-b transition-colors ${
                      isSelected
                        ? 'border-emerald-400/50 bg-emerald-50 hover:bg-emerald-100/70 dark:border-emerald-500/40 dark:bg-emerald-600/15 dark:hover:bg-emerald-600/20'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700/50 dark:hover:bg-slate-800/40'
                    } ${rowInteractive ? 'cursor-pointer' : ''}`}
                    onClick={onRowClick ? (e) => onRowClick(row, e) : undefined}
                    onContextMenu={onRowContextMenu ? (e) => onRowContextMenu(row, e) : undefined}
                    {...(onRowDoubleClick && openOnDoubleClick((e) => onRowDoubleClick(row, e)))}
                    data-context-menu={onRowContextMenu ? 'true' : undefined}
                  >
                    {selection ? (
                      <td className="w-10 py-3 pl-4 pr-0" onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${selection.rowLabel(row)}`}
                          checked={selection.isSelected(row)}
                          onChange={(event) => selection.onChange([row], event.target.checked)}
                          className="size-4 cursor-pointer align-middle accent-emerald-600"
                        />
                      </td>
                    ) : null}
                    {visibleColumns.map((col, index) => (
                      <td
                        key={col.key}
                        className={`px-4 py-3 ${index > 0 && col.tuck ? TUCK_CLASS[col.tuck] : ''} ${col.className ?? ''}`}
                      >
                        {cellContent(col, row)}
                        {index === 0
                          ? (['medium', 'wide'] as const).map((size) => {
                              const tucked = visibleColumns.filter((item, at) => at > 0 && item.tuck === size);
                              return tucked.length > 0 ? (
                                <TuckedCells
                                  key={size}
                                  wide={size === 'wide'}
                                  items={tucked.map((item) => ({ label: item.header, value: cellContent(item, row) }))}
                                />
                              ) : null;
                            })
                          : null}
                      </td>
                    ))}
                    {rowActions ? <RowActionsCell actions={rowActions(row)} alwaysMenu={rowActionsMenu} /> : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </ListTable>

      {serverPagination ? (
        <DirectoryListPagination
          page={serverPagination.page}
          pageSize={serverPagination.pageSize}
          totalPages={serverTotalPages}
          total={serverPagination.total}
          pageStart={serverPageStart}
          pageEnd={serverPageStart + paged.length}
          pageSizeOptions={serverPagination.pageSizeOptions ?? LIST_PAGE_SIZE_OPTIONS}
          onPageChange={serverPagination.onPageChange}
          onPageSizeChange={serverPagination.onPageSizeChange}
        />
      ) : sorted.length > 0 ? (
        <div className="flex flex-col gap-2 text-xs text-slate-500 dark:text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            {pageSize > 0 ? (
              <>
                <span>Rows per page</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  {pageSizeOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            <span>
              {pageSize > 0
                ? `${Math.min((page - 1) * pageSize + 1, sorted.length)}-${Math.min(page * pageSize, sorted.length)} of ${sorted.length}`
                : `${sorted.length} of ${data.length} records`}
            </span>
            {pageSize > 0 && totalPages > 1 ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={page === 1}
                  className="rounded border border-slate-200 px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700"
                >
                  Prev
                </button>
                <span>
                  Page {page} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                  disabled={page === totalPages}
                  className="rounded border border-slate-200 px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700"
                >
                  Next
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
