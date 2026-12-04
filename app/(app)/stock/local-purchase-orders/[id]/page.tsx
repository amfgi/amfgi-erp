import { redirect } from 'next/navigation';

export default async function LocalPurchaseOrderViewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/stock/local-purchase-orders?view=${encodeURIComponent(id)}`);
}
