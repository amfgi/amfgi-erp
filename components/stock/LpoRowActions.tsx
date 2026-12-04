'use client';

import { useRouter } from 'next/navigation';
import { Download, PackagePlus, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

import { Button } from '@/components/ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip';
import { useDeleteLocalPurchaseOrderMutation, type LocalPurchaseOrderDetail } from '@/store/hooks';

function IconButton({
  label,
  onClick,
  children,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="cursor-pointer"
          aria-label={label}
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            onClick();
          }}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export default function LpoRowActions({
  order,
  onDownload,
}: {
  order: Pick<LocalPurchaseOrderDetail, 'id' | 'editable' | 'filled'>;
  onDownload: (id: string) => void;
}) {
  const router = useRouter();
  const [remove, removeState] = useDeleteLocalPurchaseOrderMutation();

  return (
    <div className="flex justify-end">
      {order.editable ? (
        <IconButton label="Edit" onClick={() => router.push(`/stock/local-purchase-orders/form?edit=${order.id}`)}>
          <Pencil className="size-4" />
        </IconButton>
      ) : null}
      {order.editable ? (
        <IconButton
          label="Delete"
          disabled={removeState.isLoading}
          onClick={() => {
            if (!window.confirm('Delete this local purchase order?')) return;
            void remove(order.id)
              .unwrap()
              .then(() => toast.success('Local purchase order deleted'))
              .catch((error: { data?: { error?: string } }) => toast.error(error?.data?.error ?? 'Could not delete'));
          }}
        >
          <Trash2 className="size-4" />
        </IconButton>
      ) : null}
      {!order.filled ? (
        <IconButton
          label="Goods receipt"
          onClick={() => router.push(`/stock/goods-receipt/receive?lpo=${order.id}`)}
        >
          <PackagePlus className="size-4" />
        </IconButton>
      ) : null}
      <IconButton label="Download PDF" onClick={() => onDownload(order.id)}>
        <Download className="size-4" />
      </IconButton>
    </div>
  );
}
