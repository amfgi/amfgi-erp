import type { ReactNode } from 'react';

import { DashboardTipLink, type DashboardTipText } from '@/components/dashboard/DashboardTip';
import { materialCard, materialHeading, materialLink } from '@/components/materials/materialStyles';
import { cn } from '@/lib/utils';

/** One card of the dashboard: a heading, an optional link at the right, and its content. */
export function DashboardSection({
  title,
  note,
  link,
  children,
}: {
  title: string;
  note?: string;
  link?: { href: string; label: string; tip: DashboardTipText };
  children: ReactNode;
}) {
  return (
    <section className={cn(materialCard, 'min-w-0 p-5 sm:p-6')}>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className={materialHeading}>
          {title}
          {note ? <span className="ml-1.5 font-normal text-muted-foreground">{note}</span> : null}
        </h2>
        {link ? (
          <DashboardTipLink href={link.href} tip={link.tip} align="end" className={cn(materialLink, 'shrink-0')}>
            {link.label}
          </DashboardTipLink>
        ) : null}
      </div>
      {children}
    </section>
  );
}
