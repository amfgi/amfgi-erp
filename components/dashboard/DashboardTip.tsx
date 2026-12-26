import Link from 'next/link';
import type { ComponentProps, ReactElement, ReactNode } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip';

export type DashboardTipText = {
  /** What a click does, such as "Click to open the Customers page". */
  action: string;
  /** What the user finds there. */
  detail: string;
};

/** Says on hover that this can be clicked, and what the click gives. */
export function DashboardTip({
  tip,
  align = 'start',
  children,
}: {
  tip: DashboardTipText;
  align?: 'start' | 'center' | 'end';
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" align={align} className="py-2">
        <p className="font-semibold">{tip.action}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-[#cbd5e1]">{tip.detail}</p>
      </TooltipContent>
    </Tooltip>
  );
}

export function DashboardTipLink({
  tip,
  align,
  children,
  ...props
}: ComponentProps<typeof Link> & { tip: DashboardTipText; align?: 'start' | 'center' | 'end'; children: ReactNode }) {
  return (
    <DashboardTip tip={tip} align={align}>
      <Link {...props}>{children}</Link>
    </DashboardTip>
  );
}
