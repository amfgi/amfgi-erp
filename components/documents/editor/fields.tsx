'use client';

import { DateField } from '@/components/ui/DateField';

export function money(value: number) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function displayDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export function DocumentDateField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <DateField
      aria-label="Date"
      value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''}
      onChange={(event) => {
        if (event.target.value) onChange(event.target.value);
      }}
      className="h-auto w-[28mm] rounded-none border-0 bg-transparent px-0 py-0 shadow-none"
    />
  );
}

export function Field({
  value,
  onChange,
  readOnly,
  className,
}: {
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  className?: string;
}) {
  if (readOnly) return <span className={className}>{value}</span>;
  return (
    <input
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
      className={`bg-transparent outline-none ${className ?? ''}`}
    />
  );
}
