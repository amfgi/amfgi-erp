import Link from 'next/link';

import type { MemoPart } from '@/lib/accounting/ledgerMemo';

/** A ledger memo with its invoice and bill numbers as links. */
export default function LedgerMemo({ parts }: { parts: MemoPart[] }) {
  return parts.map((part, index) => (part.href
    ? <Link key={index} className="whitespace-nowrap font-medium text-primary underline underline-offset-2 hover:no-underline" href={part.href}>{part.text}</Link>
    : <span key={index}>{part.text}</span>));
}
