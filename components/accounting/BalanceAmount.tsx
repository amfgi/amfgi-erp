import { balanceSide } from '@/lib/accounting/ledgerColumns';
import { formatMoney } from '@/lib/accounting/rules';

/** A debit less credit balance as an amount and its side, never with a minus. Align keeps the figures of a column in line. */
export default function BalanceAmount({ fils, align = false }: { fils: number; align?: boolean }) {
  const balance = balanceSide(fils);
  return (
    <span className="whitespace-nowrap tabular-nums">
      {formatMoney(balance.fils)}
      {align || balance.side ? (
        <span className={`ml-1.5 text-xs font-normal text-muted-foreground ${align ? 'inline-block w-10 text-left' : ''}`}>{balance.side}</span>
      ) : null}
    </span>
  );
}
