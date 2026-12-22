'use client';

import { ChevronDown } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { NOT_DEPOSITED } from '@/lib/accounting/chequeBankFilter';
import type { PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';

function summary(options: PaymentAccountOption[], value: string[]): string {
  const names = options.filter((option) => value.includes(option.id)).map((option) => option.label);
  if (value.includes(NOT_DEPOSITED)) names.push('Not deposited yet');
  if (names.length === 0) return 'All';
  return names.length <= 2 ? names.join(', ') : `${names.length} selected`;
}

export default function ChequeBankFilter({
  options,
  value,
  onChange,
}: {
  options: PaymentAccountOption[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const toggle = (id: string, checked: boolean) => onChange(checked ? [...value, id] : value.filter((row) => row !== id));
  const keepOpen = (event: Event) => event.preventDefault();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Bank filter"
        className="mt-1 flex h-9 w-80 items-center justify-between gap-2 rounded-md border border-border bg-background px-3 text-sm text-foreground"
      >
        <span className="truncate" title={summary(options, value)}>{summary(options, value)}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-80 overflow-y-auto">
        <DropdownMenuItem onSelect={() => onChange([])}>All banks</DropdownMenuItem>
        <DropdownMenuSeparator />
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.id}
            checked={value.includes(option.id)}
            onCheckedChange={(checked) => toggle(option.id, checked)}
            onSelect={keepOpen}
          >
            {option.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={value.includes(NOT_DEPOSITED)}
          onCheckedChange={(checked) => toggle(NOT_DEPOSITED, checked)}
          onSelect={keepOpen}
        >
          Not deposited yet
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
