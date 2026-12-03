import React from 'react';
import { Navigate } from 'react-router-dom';
import { useOrganizationSettings } from '../../hooks/useOrganizationSettings';
import { TableSkeleton } from '../UI/LoadingSkeleton';

export default function MultipleWarehousesRoute({ children }: { children: React.ReactNode }) {
    const { data, isLoading, isError } = useOrganizationSettings();
    if (isLoading) return <div className="p-6"><TableSkeleton rowCount={4} /></div>;
    if (isError && !data) return <p className="p-6 text-sm text-danger-700" role="alert">Unable to load warehouse settings. Refresh to try again.</p>;
    if (!data?.features.multiWarehouse) return <Navigate to="/inventory/items" replace />;
    return <>{children}</>;
}
