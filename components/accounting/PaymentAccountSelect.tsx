'use client';

import SearchSelect from '@/components/ui/SearchSelect';
import type { PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';

/** Bank and petty cash picker. Each account shows its parent, such as "Bank:ABC Bank". */
export default function PaymentAccountSelect({
  items,
  value,
  onChange,
  placeholder,
  className,
}: {
  items: PaymentAccountOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <SearchSelect
      items={items}
      value={value}
      onChange={onChange}
      openOnFocus
      browseAllOnOpen
      minCharactersToSearch={0}
      dropdownInPortal
      placeholder={placeholder}
      inputProps={{ className, title: items.find((item) => item.id === value)?.label }}
      renderItem={(item) => <span className="block break-words font-medium">{item.label}</span>}
    />
  );
}
