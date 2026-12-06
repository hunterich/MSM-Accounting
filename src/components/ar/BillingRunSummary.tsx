import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/apiClient';
import Card from '../UI/Card';
import { useAuthStore } from '../../stores/useAuthStore';

type Summary = {
  lastCheckedAt: string; lastActivityAt: string | null; generated: number; errorCount: number;
  details: { invoices: Array<{ invoiceId: string; invoiceNumber: string }>; errors: Array<{ sourceId: string | null; label: string | null; message: string }> } | null;
};

export default function BillingRunSummary({ kind }: { kind: 'recurring-invoices' | 'subscriptions' }) {
  const orgId = useAuthStore(state => state.org?.id);
  const userId = useAuthStore(state => state.user?.id);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['billing-runs', orgId, userId, kind],
    queryFn: () => api.get<Summary | null>('/api/v1/billing-runs', { kind }),
    enabled: Boolean(orgId && userId),
    refetchInterval: 30_000,
  });
  return <Card title="Billing run results">
    {!orgId || !userId || isLoading ? <p>Loading run results…</p> : isError
      ? <p role="alert">{(error as Error).message}</p>
      : !data ? <p>No billing run has been recorded yet.</p>
      : <div className="space-y-2 text-sm">
        <p>Last checked: {new Date(data.lastCheckedAt).toLocaleString()}</p>
        {data.lastActivityAt ? <>
          <p>Last run with activity: {new Date(data.lastActivityAt).toLocaleString()} — {data.generated} invoice(s) created; {data.errorCount} failed.</p>
          {data.details?.invoices.length ? <ul className="list-disc pl-5">
            {data.details.invoices.map(invoice => <li key={invoice.invoiceId}><Link to={`/ar/invoices/edit?invoiceId=${encodeURIComponent(invoice.invoiceId)}`}>{invoice.invoiceNumber}</Link></li>)}
          </ul> : null}
          {data.details?.errors.length ? <ul className="list-disc pl-5" role="alert">
            {data.details.errors.map((item, index) => <li key={index}>{item.label ? `${item.label}: ` : ''}{item.message}</li>)}
          </ul> : null}
          {(data.generated > 50 || data.errorCount > 50) && <p>Showing up to 50 invoices and 50 errors.</p>}
        </> : <p>No invoices or errors in recorded runs yet.</p>}
      </div>}
  </Card>;
}
