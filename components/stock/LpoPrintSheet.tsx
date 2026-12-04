'use client';

import type { LocalPurchaseOrderDetail } from '@/store/hooks';

function money(value: number) {
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function day(value: string | null) {
  if (!value) return '';
  return value.slice(0, 10);
}

export default function LpoPrintSheet({ order }: { order: LocalPurchaseOrderDetail }) {
  const lines = order.lines;
  return (
    <article
      className="lpo-page relative mx-auto bg-white text-slate-900"
      style={{ width: '210mm', minHeight: '297mm', padding: '14mm', fontFamily: 'Calibri, Candara, Arial, sans-serif' }}
    >
      {order.company.letterheadUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={order.company.letterheadUrl} alt="" className="mb-4 max-h-24 w-full object-contain object-left" />
      ) : (
        <header className="mb-6 border-b border-slate-300 pb-3">
          <h1 className="text-xl font-semibold">{order.company.name}</h1>
          {order.company.address ? <p className="mt-1 whitespace-pre-line text-sm">{order.company.address}</p> : null}
          <p className="mt-1 text-sm">
            {[order.company.phone, order.company.email].filter(Boolean).join(' · ')}
          </p>
        </header>
      )}
      <div className="mb-4 flex items-start justify-between gap-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Local purchase order</p>
          <p className="text-lg font-semibold">{order.lpoNumber}</p>
          <p className="mt-2 text-sm">Supplier: {order.supplierName}</p>
        </div>
        <div className="text-right text-sm">
          <p>Order date: {day(order.orderDate)}</p>
          {order.expectedDate ? <p>Expected: {day(order.expectedDate)}</p> : null}
        </div>
      </div>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-400 text-left">
            <th className="py-2 pr-2">Material</th>
            <th className="py-2 pr-2">UOM</th>
            <th className="py-2 pr-2 text-right">Qty</th>
            <th className="py-2 pr-2 text-right">Unit cost</th>
            <th className="py-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id} className="border-b border-slate-200">
              <td className="py-2 pr-2">{line.materialName}</td>
              <td className="py-2 pr-2">{line.unit}</td>
              <td className="py-2 pr-2 text-right">{line.quantity}</td>
              <td className="py-2 pr-2 text-right">{money(line.unitCost)}</td>
              <td className="py-2 text-right">{money(line.quantity * line.unitCost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 ml-auto w-56 text-sm">
        <div className="flex justify-between"><span>Subtotal</span><span>{money(order.subtotal)}</span></div>
        {order.includeTax ? (
          <div className="flex justify-between"><span>Tax</span><span>{money(order.taxAmount ?? 0)}</span></div>
        ) : null}
        <div className="mt-1 flex justify-between border-t border-slate-400 pt-1 font-semibold">
          <span>Total</span><span>{money(order.total)}</span>
        </div>
      </div>
      {order.notes ? <p className="mt-6 whitespace-pre-line text-sm">{order.notes}</p> : null}
    </article>
  );
}
