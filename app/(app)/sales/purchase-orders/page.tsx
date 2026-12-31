'use client';

import SalesListPage from '@/components/sales/SalesListPage';

export default function PurchaseOrdersPage() {
  return (
    <SalesListPage
      eyebrow="Sales"
      title="Purchase Orders"
      description="Received purchase orders with their quotation and job. Use Job to see the ones that have no job yet, and Status to find lost or cancelled ones."
      stage="PURCHASE_ORDER"
      showClosureFilter
      showJobFilter
    />
  );
}
