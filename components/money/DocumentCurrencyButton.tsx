'use client';

import { useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';

import Modal from '@/components/ui/Modal';
import SearchSelect from '@/components/ui/SearchSelect';
import { Button } from '@/components/ui/shadcn/button';
import { CURRENCIES, currencyDecimals, formatCurrencyAmount } from '@/lib/money/currencies';
import { AED_DOCUMENT, cleanDocumentCurrency, isForeign, rateText, readRate, toBaseFils, type DocumentCurrency } from '@/lib/money/documentCurrency';

const ITEMS = CURRENCIES.map((currency) => ({
  id: currency.code,
  label: `${currency.code} · ${currency.name}`,
  searchText: `${currency.code} ${currency.name}`,
}));

const LABEL = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground';

/**
 * The currency of one document. The button opens a popup to pick the currency and type its exchange rate:
 * how much 1 of the company's default currency is in it. The rate belongs to this document only.
 */
export default function DocumentCurrencyButton({ value, base, disabled = false, totalMinor, onApply }: {
  value: DocumentCurrency | undefined;
  /** The company's default currency. */
  base: string;
  disabled?: boolean;
  /** The document's total in its smallest unit, once it is in this currency. */
  totalMinor?: (currency: DocumentCurrency | undefined) => number;
  onApply: (currency: DocumentCurrency | undefined) => void;
}) {
  const current = value ?? AED_DOCUMENT;
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(current.code);
  const [rate, setRate] = useState('');

  const same = code === base;
  const rateNumber = same ? 1 : readRate(rate);
  const next = cleanDocumentCurrency({ code, rate: rate.replace(/,/g, '').trim(), base });
  const minor = code && rateNumber != null && totalMinor ? totalMinor(next) : 0;

  function openPopup() {
    setCode(current.code);
    // A rate against an earlier default currency says nothing about this one.
    setRate(isForeign(value) && value.base === base ? value.rate : '');
    setOpen(true);
  }

  function apply() {
    if (!code || rateNumber == null) return;
    onApply(next);
    setOpen(false);
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="mt-1.5 h-9 w-full justify-between gap-2 px-2 font-normal"
        disabled={disabled}
        title="Change the currency and exchange rate"
        onClick={openPopup}
      >
        <span className="min-w-0 truncate">
          <span className="font-semibold">{current.code}</span>
          {isForeign(value) ? <span className="ml-2 text-muted-foreground">{rateText(value)}</span> : null}
        </span>
        <ArrowLeftRight className="size-4 shrink-0 text-muted-foreground" />
      </Button>
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Currency"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="button" disabled={!code || rateNumber == null} onClick={apply}>Apply</Button>
          </>
        )}
      >
        <div className="flex flex-col gap-4">
          <div>
            <span className={LABEL}>Currency</span>
            <SearchSelect
              items={ITEMS}
              value={code}
              onChange={(nextCode) => {
                if (nextCode !== code) setRate('');
                setCode(nextCode);
              }}
              placeholder="Search currency"
              openOnFocus
              minCharactersToSearch={0}
              dropdownInPortal
            />
          </div>
          {code && !same ? (
            <label className="block">
              <span className={LABEL}>Exchange rate</span>
              <span className="mt-1.5 flex items-center gap-2 text-sm text-foreground">
                <span className="shrink-0">1 {base} =</span>
                <input
                  value={rate}
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={`How many ${code} is 1 ${base}`}
                  className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-right tabular-nums outline-none focus-visible:border-ring"
                  onChange={(event) => setRate(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    apply();
                  }}
                />
                <span className="shrink-0">{code}</span>
              </span>
              {rate.trim() && rateNumber == null ? (
                <span className="mt-1 block text-xs text-destructive">Enter a number above zero, with up to 10 decimal places.</span>
              ) : null}
            </label>
          ) : null}
          {code && !same && rateNumber != null && minor > 0 ? (
            <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">
              Total {formatCurrencyAmount(minor / 10 ** currencyDecimals(code), code)}
              <span className="mt-0.5 block font-semibold">{formatCurrencyAmount(toBaseFils(minor, currencyDecimals(code), rateNumber) / 100, base)} in the accounts</span>
            </p>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
