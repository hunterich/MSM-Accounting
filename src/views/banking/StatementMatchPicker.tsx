import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/apiClient';
import { formatDateID, formatIDR } from '../../utils/formatters';

type Candidate = { id: string; number: string | null; reference: string | null; date: string; description: string; amount: string };
type Result = { data: Candidate[]; nextCursor: string | null };

export default function StatementMatchPicker({ lineId, disabled, onSelect }: {
  lineId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [date, setDate] = useState('');
  const [filters, setFilters] = useState({ search: '', date: '' });
  const [history, setHistory] = useState<string[]>([]);
  const after = history.at(-1);
  const result = useQuery({
    queryKey: ['bankTransactions', 'statementCandidates', lineId, filters, after],
    queryFn: () => api.get<Result>(`/api/v1/bank-statements/${encodeURIComponent(lineId)}/candidates`, { ...filters, after }),
    enabled: open && !disabled,
    retry: false,
  });
  const nextCursor = result.data?.nextCursor;
  return (
    <div className="min-w-[240px]">
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined}
        className="rounded border border-neutral-300 px-3 py-2 text-sm disabled:opacity-60"
        disabled={disabled} onClick={() => setOpen(value => !value)}>
        {open ? 'Close transaction search' : 'Match to transaction…'}
      </button>
      {open && <div id={id} className="mt-2 max-w-[380px] space-y-2">
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault();
          setHistory([]);
          setFilters({ search: search.trim(), date });
        }}>
          <label className="text-xs">Reference or description
            <input autoFocus type="search" value={search} onChange={e => setSearch(e.target.value)}
              className="block w-full rounded border border-neutral-300 px-2 py-1" maxLength={160} />
          </label>
          <label className="text-xs">Transaction date
            <input type="date" value={date} onChange={e => setDate(e.target.value)}
              className="block rounded border border-neutral-300 px-2 py-1" />
          </label>
          <button type="submit" className="rounded border border-neutral-300 px-2 py-1 text-sm" disabled={disabled}>Search</button>
        </form>
        <p className="text-xs">Only transactions matching this statement line's amount are shown.</p>
        {result.isFetching && <p role="status">Finding transactions…</p>}
        {result.isError && <div role="alert" className="text-sm text-danger-700">
          Couldn’t load matching transactions.{' '}
          <button type="button" className="underline" disabled={disabled || result.isFetching} onClick={() => void result.refetch()}>Retry</button>
          {history.length > 0 && <> · <button type="button" className="underline" onClick={() => setHistory([])}>First page</button></>}
        </div>}
        {result.isSuccess && !result.isFetching && <>
          {result.data.data.length === 0 && <p role="status">
            {nextCursor ? 'No eligible transactions on this page. Check the next page.' : 'No matching transactions found.'}
          </p>}
          <ul className="max-h-56 overflow-auto space-y-1">
            {result.data.data.map(tx => <li key={tx.id}>
              <button type="button" disabled={disabled} className="block w-full rounded border border-neutral-200 px-2 py-1 text-left text-sm hover:bg-neutral-50"
                onClick={() => { onSelect(tx.id); setOpen(false); }}>
                <span className="block font-medium">{tx.description || tx.number || tx.id}</span>
                <span className="block text-xs">{[tx.reference, tx.number, formatDateID(tx.date), formatIDR(Number(tx.amount))].filter(Boolean).join(' · ')}</span>
              </button>
            </li>)}
          </ul>
          {(history.length > 0 || nextCursor) && <div className="flex gap-3 text-sm">
            <button type="button" className="underline disabled:opacity-60" disabled={disabled || history.length === 0}
              onClick={() => setHistory(previous => previous.slice(0, -1))}>Previous page</button>
            <button type="button" className="underline disabled:opacity-60" disabled={disabled || !nextCursor}
              onClick={() => { if (nextCursor) setHistory(previous => [...previous, nextCursor]); }}>Next page</button>
          </div>}
        </>}
      </div>}
    </div>
  );
}
