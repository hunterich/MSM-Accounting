import React from 'react';
import { useSalesOrder } from '../../../hooks/useAR';
import { toSalesOrderView } from '../../../lib/salesOrderView';
import { useSettingsStore } from '../../../stores/useSettingsStore';
import PrintPreviewModal from '../../UI/PrintPreviewModal';
import SalesOrderPrintTemplate from '../../print/SalesOrderPrintTemplate';

export default function SalesOrderPrintPreview({ orderId, onClose }: { orderId: string; onClose: () => void }) {
    const { data, isLoading, error } = useSalesOrder(orderId);
    const company = useSettingsStore((s) => s.companyInfo);
    const printSettings = useSettingsStore((s) => s.printSettings);
    const order = data ? toSalesOrderView(data) : null;

    return (
        <PrintPreviewModal isOpen onClose={onClose} title="Sales Order Print Preview"
            documentTitle={`SalesOrder_${order?.no || orderId}`} defaultPaperSize={printSettings.defaultPaperSize} outputDisabled={!order}>
            {order ? (
                <SalesOrderPrintTemplate salesOrder={{ ...order, id: order.no }} lineItems={order.items.map((line) => ({ ...line }))}
                    company={{ ...company }} options={printSettings} />
            ) : <p className="p-6 text-sm text-neutral-600">{error ? `Could not load sales order: ${error.message}` : isLoading ? 'Loading sales order…' : 'Sales order not found.'}</p>}
        </PrintPreviewModal>
    );
}
