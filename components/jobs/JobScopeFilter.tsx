'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { materialLink } from '@/components/materials/materialStyles';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';

export interface JobScopeOption {
  id: string;
  jobNumber: string;
  description?: string | null;
  isParent: boolean;
}

interface JobScopeFilterProps {
  options: JobScopeOption[];
  selectedIds: string[];
  onChange: (next: string[]) => void;
}

/** Small dropdown checkbox group used to pick which jobs (parent + variations) drive the ledger sections. */
export default function JobScopeFilter({ options, selectedIds, onChange }: JobScopeFilterProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const toggle = (id: string) => {
    onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
  };

  const buttonLabel =
    selectedIds.length === options.length
      ? `All jobs (${options.length})`
      : selectedIds.length === 0
        ? 'No jobs'
        : `${selectedIds.length} of ${options.length} jobs`;

  return (
    <div className="relative" ref={ref}>
      <Button type="button" variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen((prev) => !prev)}>
        <span className="font-normal text-muted-foreground">Scope:</span>
        {buttonLabel}
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
      </Button>

      {open ? (
        <div className="absolute left-0 z-40 mt-1 w-[min(calc(100vw-3rem),21rem)] rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-lg sm:left-auto sm:right-0">
          <div className="flex items-center justify-between gap-3 px-2 py-1">
            <span className="text-xs text-muted-foreground">{selectedIds.length} of {options.length} selected</span>
            <span className="flex gap-4">
              <button type="button" className={materialLink} onClick={() => onChange(options.map((option) => option.id))}>All</button>
              <button type="button" className={materialLink} onClick={() => onChange([])}>None</button>
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto">
            {options.map((option) => (
              <label key={option.id} className="flex cursor-pointer items-start gap-2.5 rounded-lg p-2 hover:bg-muted">
                <input
                  type="checkbox"
                  checked={selectedIds.includes(option.id)}
                  onChange={() => toggle(option.id)}
                  className="mt-0.5 size-4 shrink-0 accent-teal-700"
                />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <span className="break-all text-sm font-medium">{option.jobNumber}</span>
                    <span className="rounded-full bg-muted px-2 text-[11px] text-muted-foreground">{option.isParent ? 'Parent' : 'Variation'}</span>
                  </span>
                  {option.description ? <span className="block truncate text-xs text-muted-foreground">{option.description}</span> : null}
                </span>
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
