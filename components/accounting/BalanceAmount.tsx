import { formatMoney } from '@/lib/accounting/rules';

/** A debit less credit balance. A credit balance has a minus, and the page says what the minus means. */
export default function BalanceAmount({ fils }: { fils: number }) {
  return <span className="whitespace-nowrap tabular-nums">{formatMoney(fils)}</span>;
}
