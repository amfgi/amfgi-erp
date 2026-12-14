'use client';

import { useEffect, useId, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';

import { cn } from '@/lib/utils';
import { formatDate, parseDmyToYmd } from '@/lib/utils/formatters';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

type DateFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max'
> & {
  value?: string;
  defaultValue?: string;
  min?: string;
  max?: string;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
};

function ymdInRange(ymd: string, min?: string, max?: string) {
  if (!ymd) return true;
  if (min && ymd < min) return false;
  if (max && ymd > max) return false;
  return true;
}

function monthLabel(year: number, month: number) {
  return new Date(year, month - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function shiftMonth(year: number, month: number, delta: number) {
  const next = new Date(year, month - 1 + delta, 1);
  return { year: next.getFullYear(), month: next.getMonth() + 1 };
}

function buildDays(year: number, month: number) {
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const count = new Date(year, month, 0).getDate();
  const cells: Array<string | null> = Array.from({ length: firstWeekday }, () => null);
  for (let day = 1; day <= count; day += 1) {
    const monthText = String(month).padStart(2, '0');
    const dayText = String(day).padStart(2, '0');
    cells.push(`${year}-${monthText}-${dayText}`);
  }
  return cells;
}

function splitFieldClass(className?: string) {
  const outer: string[] = [];
  const inner: string[] = [];
  for (const item of (className ?? '').split(/\s+/).filter(Boolean)) {
    const bare = item.replace(/^(sm|md|lg|xl|2xl):/, '');
    if (/^(m|mt|mr|mb|ml|mx|my|w|min-w|max-w|h|min-h|max-h|basis|grow|shrink|self|col|row)-/.test(bare)) {
      outer.push(item);
    } else {
      inner.push(item);
    }
  }
  if (!outer.some((item) => /(?:^|:)w-/.test(item))) outer.push('w-full');
  return { outer: outer.join(' '), inner: inner.join(' ') };
}

function viewFromYmd(ymd: string) {
  const parsed = parseDmyToYmd(ymd);
  if (!parsed) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  const [year, month] = parsed.split('-').map(Number);
  return { year, month };
}

export function DateField({
  value,
  defaultValue,
  min,
  max,
  onChange,
  name,
  id,
  required,
  disabled,
  className,
  placeholder = 'DD-MM-YYYY',
  onBlur,
  onFocus,
  ...rest
}: DateFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const isControlled = value !== undefined;
  const initial = parseDmyToYmd(isControlled ? value : defaultValue) ?? '';
  const [committed, setCommitted] = useState(initial);
  const [text, setText] = useState(initial ? formatDate(initial) : '');
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [view, setView] = useState(() => viewFromYmd(initial));
  const [panelStyle, setPanelStyle] = useState<{ top: number; left: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isControlled || focused) return;
    const next = parseDmyToYmd(value) ?? '';
    setCommitted(next);
    setText(next ? formatDate(next) : '');
  }, [focused, isControlled, value]);

  useEffect(() => {
    if (!open) return;
    function place() {
      const anchor = rootRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const width = 280;
      const height = 320;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const below = rect.bottom + 4;
      const top = below + height > window.innerHeight ? Math.max(8, rect.top - height - 4) : below;
      setPanelStyle({ top, left });
    }
    place();
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  function emit(next: string) {
    setCommitted(next);
    onChange?.({ target: { value: next }, currentTarget: { value: next } } as ChangeEvent<HTMLInputElement>);
  }

  function commit(next: string) {
    if (next && !ymdInRange(next, min, max)) return false;
    emit(next);
    setText(next ? formatDate(next) : '');
    return true;
  }

  function selectDay(ymd: string) {
    if (!ymdInRange(ymd, min, max)) return;
    commit(ymd);
    setView(viewFromYmd(ymd));
    setOpen(false);
  }

  const fieldClass = splitFieldClass(className);
  const days = buildDays(view.year, view.month);
  const calendar = open && panelStyle && typeof document !== 'undefined'
    ? createPortal(
      <div
        ref={panelRef}
        role="dialog"
        aria-label="Choose a date"
        className="fixed z-[200] w-[17.5rem] rounded-lg border border-border bg-background p-3 text-foreground shadow-lg"
        style={{ top: panelStyle.top, left: panelStyle.left }}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm hover:bg-accent"
            onClick={() => setView((current) => shiftMonth(current.year, current.month, -1))}
          >
            ‹
          </button>
          <p className="text-sm font-medium">{monthLabel(view.year, view.month)}</p>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm hover:bg-accent"
            onClick={() => setView((current) => shiftMonth(current.year, current.month, 1))}
          >
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-muted-foreground">
          {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {days.map((ymd, index) => {
            if (!ymd) return <span key={`empty-${index}`} />;
            const dayNumber = Number(ymd.slice(-2));
            const blocked = !ymdInRange(ymd, min, max);
            const selected = ymd === committed;
            return (
              <button
                key={ymd}
                type="button"
                disabled={blocked}
                onClick={() => selectDay(ymd)}
                className={cn(
                  'h-8 rounded-md text-sm',
                  selected ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
                  blocked && 'cursor-not-allowed opacity-30 hover:bg-transparent',
                )}
              >
                {dayNumber}
              </button>
            );
          })}
        </div>
      </div>,
      document.body,
    )
    : null;

  return (
    <div ref={rootRef} className={cn('relative', fieldClass.outer)}>
      <input
        {...rest}
        type="text"
        id={fieldId}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        inputMode="numeric"
        autoComplete="off"
        aria-haspopup="dialog"
        aria-expanded={open}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          const parsed = parseDmyToYmd(text);
          if (text.trim() === '') commit('');
          else if (!parsed || !ymdInRange(parsed, min, max)) setText(committed ? formatDate(committed) : '');
          else commit(parsed);
          onBlur?.(event);
        }}
        onChange={(event) => {
          const nextText = event.target.value;
          setText(nextText);
          if (nextText.trim() === '') {
            emit('');
            return;
          }
          const parsed = parseDmyToYmd(nextText);
          if (parsed && ymdInRange(parsed, min, max)) emit(parsed);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setView(viewFromYmd(committed));
            setOpen(true);
          }
          if (event.key === 'Escape') setOpen(false);
          rest.onKeyDown?.(event);
        }}
        className={cn(
          'flex h-9 w-full rounded-md border border-border bg-background px-3 py-1.5 pr-9 text-sm text-foreground',
          'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          'disabled:cursor-not-allowed disabled:opacity-50',
          fieldClass.outer.includes('h-') && 'h-full',
          fieldClass.inner,
        )}
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        aria-label="Open calendar"
        className="absolute right-1 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (disabled) return;
          setView(viewFromYmd(committed));
          setOpen((current) => !current);
        }}
      >
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3M4 11h16M5 5h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z" />
        </svg>
      </button>
      {name ? <input type="hidden" name={name} value={committed} /> : null}
      {calendar}
    </div>
  );
}
