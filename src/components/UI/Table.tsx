import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import ListPagination, { type ListPaginationProps } from './ListPagination';
import RecordCount from './RecordCount';
import { TableSkeleton } from './LoadingSkeleton';

const AUTO_VIRTUALIZE_THRESHOLD = 50;

export interface TableColumn<T = Record<string, unknown>> {
    key: string;
    label: string;
    align?: 'left' | 'right' | 'center';
    /** Column width (any CSS width, e.g. '8rem' or '15%'). Unset columns share the rest. */
    width?: string;
    sortable?: boolean;
    render?: (value: unknown, row: T) => React.ReactNode;
}

export interface TableSort {
    key: string;
    direction: 'ascending' | 'descending';
}
type SortConfig = TableSort;

interface TableProps<T = Record<string, unknown>> {
    error?: unknown;
    pagination?: ListPaginationProps;
    columns: TableColumn<T>[];
    data: T[];
    onRowClick?: (row: T) => void;
    className?: string;
    virtualize?: boolean | 'auto';
    maxHeight?: number | string;
    rowHeight?: number;
    showCount?: boolean;
    countLabel?: string;
    isLoading?: boolean;
    loadingLabel?: string;
    loadingRowCount?: number;
    /**
     * Server-side sorting. With `onSortChange` the table only shows `sort` and
     * reports header clicks; the caller re-queries. A paginated table without
     * it does not offer header sorting at all: sorting in the browser would only
     * reorder the current page, which reads as a sort of the whole list.
     */
    sort?: TableSort | null;
    onSortChange?: (sort: TableSort) => void;
}

// Left is the grid default (header cells included), so it needs no class.
const alignClass = (align?: 'left' | 'right' | 'center'): string =>
    align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : '';

const WIDE_KEYS = /name|description|memo|notes?|vendor|customer|employee|account|title|reference|item/i;
const columnWeight = (column: TableColumn<never>): number => {
    if (!column.label.trim()) return 2; // row actions
    if (column.align === 'right' || column.align === 'center') return 1.2;
    if (WIDE_KEYS.test(column.key) || WIDE_KEYS.test(column.label)) return 2.5;
    return 1.2;
};

const Table = <T extends Record<string, unknown>>({
    error,
    pagination,
    columns,
    data,
    onRowClick,
    className = '',
    virtualize = 'auto',
    maxHeight = 600,
    rowHeight = 28,
    showCount = false,
    countLabel = 'records',
    isLoading = false,
    loadingLabel = 'Loading records...',
    loadingRowCount = 6,
    sort,
    onSortChange,
}: TableProps<T>): React.ReactElement => {
    const [localSort, setLocalSort] = useState<SortConfig | null>(null);
    const serverSort = Boolean(onSortChange);
    const sortingEnabled = serverSort || !pagination;
    const sortConfig = serverSort ? sort ?? null : localSort;
    const scrollElementRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (pagination && scrollElementRef.current) scrollElementRef.current.scrollTop = 0;
    }, [pagination?.page, pagination?.limit, data]);

    const rows = Array.isArray(data) ? data : [];

    const sortedData = useMemo(() => {
        const sortableItems = [...rows];
        if (sortConfig !== null && !serverSort) {
            sortableItems.sort((a, b) => {
                const aVal = a[sortConfig.key] as string | number | null | undefined;
                const bVal = b[sortConfig.key] as string | number | null | undefined;
                if ((aVal ?? '') < (bVal ?? '')) {
                    return sortConfig.direction === 'ascending' ? -1 : 1;
                }
                if ((aVal ?? '') > (bVal ?? '')) {
                    return sortConfig.direction === 'ascending' ? 1 : -1;
                }
                return 0;
            });
        }
        return sortableItems;
    }, [rows, sortConfig, serverSort]);

    const shouldVirtualize = useMemo(() => {
        if (virtualize === true) return true;
        if (virtualize === false) return false;
        return sortedData.length > AUTO_VIRTUALIZE_THRESHOLD;
    }, [virtualize, sortedData.length]);

    const rowVirtualizer = useVirtualizer({
        count: shouldVirtualize ? sortedData.length : 0,
        getScrollElement: () => scrollElementRef.current,
        estimateSize: () => rowHeight,
        overscan: 8,
    });

    const requestSort = (key: string): void => {
        let direction: 'ascending' | 'descending' = 'ascending';
        if (sortConfig && sortConfig.key === key && sortConfig.direction === 'ascending') {
            direction = 'descending';
        }
        if (onSortChange) onSortChange({ key, direction });
        else setLocalSort({ key, direction });
    };

    // The virtualized grid is fixed-layout (header and rows are separate tables
    // that must line up), so its columns cannot size to content. Rather than an
    // equal share each, weight them: names and descriptions take the room,
    // amounts, codes and dates less. An explicit `width` always wins.
    const columnWidths = useMemo(() => {
        const weights = columns.map(columnWeight);
        const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
        return columns.map((column, index) => column.width ?? `${((weights[index] / total) * 100).toFixed(2)}%`);
    }, [columns]);
    const hasExplicitWidths = columns.some((column) => column.width);

    const renderColGroup = (): React.ReactElement => (
        <colgroup>
            {columns.map((_, index) => (
                <col key={index} style={{ width: columnWidths[index] }} />
            ))}
        </colgroup>
    );

    const renderHeaderCells = (): React.ReactElement => (
        <tr>
            {columns.map((column, index) => {
                const col = { ...column, sortable: column.sortable && sortingEnabled };
                return (
                <th
                    key={index}
                    scope="col"
                    // Headers line up with their column: text left, numbers right.
                    className={`${col.sortable ? 'sortable' : ''} ${alignClass(col.align)}`.trim()}
                    onClick={() => (col.sortable ? requestSort(col.key) : null)}
                    // Sortable headers were mouse-only: reachable by Tab, operable
                    // with Enter/Space, and announced with their current order.
                    tabIndex={col.sortable ? 0 : undefined}
                    onKeyDown={col.sortable ? (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            requestSort(col.key);
                        }
                    } : undefined}
                    aria-sort={col.sortable
                        ? (sortConfig?.key === col.key ? sortConfig.direction : 'none')
                        : undefined}
                >
                    {col.sortable && (
                        <span className="acc-grid-sort" aria-hidden="true">
                            {sortConfig?.key === col.key ? (sortConfig.direction === 'ascending' ? '▲' : '▼') : '⇅'}
                        </span>
                    )}
                    {col.label}
                </th>
                );
            })}
        </tr>
    );

    const renderRow = (row: T, rowKey: string, rowIndex: number, style: React.CSSProperties | null = null, measureRef: ((node: Element | null) => void) | null = null, rowClassName = ''): React.ReactElement => (
        <tr
            key={rowKey}
            data-index={rowIndex}
            ref={measureRef}
            style={style || undefined}
            onClick={() => onRowClick && onRowClick(row)}
            className={`${onRowClick ? 'cursor-pointer' : ''} ${rowClassName}`}
        >
            {columns.map((col, colIndex) => (
                <td key={colIndex} className={alignClass(col.align)}>
                    {col.render ? col.render(row?.[col.key], row) : (row?.[col.key] as React.ReactNode)}
                </td>
            ))}
        </tr>
    );

    if (isLoading) {
        return (
            <TableSkeleton
                columnCount={columns.length}
                rowCount={loadingRowCount}
                showCount={showCount}
                className={className}
                label={loadingLabel}
            />
        );
    }

    if (error || sortedData.length === 0) {
        return (
            <div className={`acc-grid-wrap ${className}`}>
                {error ? <div role="alert" className="p-4 text-center text-red-700">{error instanceof Error ? error.message : 'Unable to load records. Please try again.'}</div>
                    : <div className="p-4 text-center text-neutral-600">No data available</div>}
                {pagination ? <ListPagination {...pagination} label={countLabel} /> : showCount ? <RecordCount count={sortedData.length} label={countLabel} /> : null}
            </div>
        );
    }

    if (!shouldVirtualize) {
        return (
            <div className={`acc-grid-wrap ${className}`}>
                <div ref={scrollElementRef} tabIndex={0} aria-label={`${countLabel} table`} className="w-full overflow-auto" style={{ maxHeight }}>
                    <table className="acc-grid">
                        {hasExplicitWidths ? renderColGroup() : null}
                        <thead>
                            {renderHeaderCells()}
                        </thead>
                        <tbody>
                            {sortedData.map((row, rowIndex) =>
                                renderRow(
                                    row,
                                    `row-${rowIndex}`,
                                    rowIndex,
                                    null,
                                    null,
                                    rowIndex === sortedData.length - 1 ? 'last:[&_td]:border-b-0' : ''
                                )
                            )}
                        </tbody>
                    </table>
                </div>
                {pagination ? <ListPagination {...pagination} label={countLabel} /> : showCount ? <RecordCount count={sortedData.length} label={countLabel} /> : null}
            </div>
        );
    }

    const virtualRows = rowVirtualizer.getVirtualItems();

    return (
        <div className={`acc-grid-wrap ${className}`}>
                <div className="w-full overflow-x-auto">
                    <table className="acc-grid table-fixed">
                        {renderColGroup()}
                        <thead>
                            {renderHeaderCells()}
                        </thead>
                    </table>
                </div>

            <div
                ref={scrollElementRef}
                className="table-virtual-scroll"
                style={{ maxHeight: typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight }}
            >
                <div
                    className="table-virtual-inner"
                    style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: 'relative' }}
                >
                    {virtualRows.map((virtualRow) => {
                        const row = sortedData[virtualRow.index];
                        if (!row) return null;

                        return (
                            <table
                                key={`virtual-row-${virtualRow.index}`}
                                data-index={virtualRow.index}
                                ref={(node) => {
                                    if (node) rowVirtualizer.measureElement(node);
                                }}
                                className="table-virtual-row acc-grid table-fixed"
                                style={{
                                    top: 0,
                                    transform: `translateY(${virtualRow.start}px)`,
                                }}
                            >
                                {renderColGroup()}
                                <tbody>
                                    <tr
                                        onClick={() => onRowClick && onRowClick(row)}
                                        className={`${onRowClick ? 'cursor-pointer' : ''} hover:bg-neutral-50`}
                                    >
                                        {columns.map((col, colIndex) => (
                                            <td key={colIndex} className={`py-3 px-4 text-neutral-900 border-b border-neutral-200 ${alignClass(col.align)}`}>
                                                {col.render ? col.render(row?.[col.key], row) : (row?.[col.key] as React.ReactNode)}
                                            </td>
                                        ))}
                                    </tr>
                                </tbody>
                            </table>
                        );
                    })}
                </div>
            </div>

            {pagination ? <ListPagination {...pagination} label={countLabel} /> : showCount ? <RecordCount count={sortedData.length} label={countLabel} /> : null}
        </div>
    );
};

export default Table;
