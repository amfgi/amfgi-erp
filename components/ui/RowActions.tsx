'use client';

import type { FocusEvent, MouseEvent, ReactNode, SyntheticEvent } from 'react';
import { useRouter } from 'next/navigation';
import { MoreVertical, type LucideIcon } from 'lucide-react';

import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/shadcn/tooltip';
import { cn } from '@/lib/utils';

export type RowAction = {
  label: string;
  icon: LucideIcon;
  /** Page to open. Use onClick for anything else. */
  href?: string;
  onClick?: () => void;
  tone?: 'danger' | 'success';
  disabled?: boolean;
  /** Still running: disabled, with a pulsing icon. */
  busy?: boolean;
  /** Stays an icon next to the three-dot menu. */
  pinned?: boolean;
};

export type RowActionList = Array<RowAction | false | '' | null | undefined>;

const TONE_CLASS = {
  danger: 'text-destructive hover:text-destructive focus:text-destructive',
  success:
    'text-emerald-600 hover:text-emerald-600 focus:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-400 dark:focus:text-emerald-400',
};

const ICON_BUTTON_CLASS = 'size-8 cursor-pointer text-muted-foreground pointer-coarse:size-10';

const stop = (event: SyntheticEvent) => event.stopPropagation();

/** Focus that comes back after a menu or dialog closes should not bring the tooltip up again. */
const keyboardFocusOnly = (event: FocusEvent<HTMLElement>) => {
  if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
};

/**
 * Props for a list row that opens on a double click, with the hint for it.
 * A double click on a button, link or tick box in the row does not open it.
 */
export function openOnDoubleClick(open: (event: MouseEvent) => void) {
  return {
    title: 'Double-click to open',
    onDoubleClick: (event: MouseEvent) => {
      const target = event.target as Element;
      // A dialog opened from the row is outside the row on the page, but its clicks still reach this handler.
      if (!event.currentTarget.contains(target)) return;
      if (target.closest('a, button, input, select, textarea, label')) return;
      // The browser marks the word under a double click.
      window.getSelection()?.removeAllRanges();
      open(event);
    },
  };
}

/**
 * Buttons at the right of a list row: one or two show as icons, three or more go in a three-dot menu, except a pinned one.
 * With `alwaysMenu` even one or two go in the menu.
 */
export function RowActions({ actions, className, alwaysMenu = false }: { actions: RowActionList; className?: string; alwaysMenu?: boolean }) {
  const router = useRouter();
  const list = actions.filter((action): action is RowAction => Boolean(action));
  if (list.length === 0) return null;
  const useMenu = alwaysMenu || list.length > 2;
  const inMenu = useMenu ? list.filter((action) => !action.pinned) : [];
  const icons = useMenu ? list.filter((action) => action.pinned) : list;

  const run = (action: RowAction) => {
    if (action.onClick) action.onClick();
    else if (action.href) router.push(action.href);
  };

  return (
    <div
      className={cn('flex items-center justify-end gap-0.5', className)}
      // The buttons have their own tooltips, so the row's hint stays off here.
      title=""
      onClick={stop}
      onDoubleClick={stop}
      onKeyDown={stop}
    >
      <TooltipProvider delayDuration={300}>
        {icons.map((action) => (
          <Tooltip key={action.label}>
            <TooltipTrigger asChild onFocus={keyboardFocusOnly}>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(ICON_BUTTON_CLASS, action.tone && TONE_CLASS[action.tone])}
                aria-label={action.label}
                data-nav-href={action.href}
                disabled={action.disabled || action.busy}
                onClick={() => run(action)}
              >
                <action.icon className={cn('size-4', action.busy && 'animate-pulse')} />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="z-100">{action.label}</TooltipContent>
          </Tooltip>
        ))}
        {inMenu.length > 0 ? (
          <DropdownMenu modal={false}>
            <Tooltip>
              <TooltipTrigger asChild onFocus={keyboardFocusOnly}>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="icon" className={ICON_BUTTON_CLASS} aria-label="Actions">
                    <MoreVertical className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent className="z-100">Actions</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="min-w-44">
              {inMenu.map((action) => (
                <DropdownMenuItem
                  key={action.label}
                  disabled={action.disabled || action.busy}
                  data-nav-href={action.href}
                  className={cn('cursor-pointer pointer-coarse:py-2.5', action.tone && TONE_CLASS[action.tone])}
                  onSelect={() => run(action)}
                >
                  <action.icon className={cn('size-4', action.busy && 'animate-pulse')} />
                  {action.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </TooltipProvider>
    </div>
  );
}

/** Heading above the row buttons. */
export function RowActionsHead({ className }: { className?: string }) {
  return (
    <th data-row-actions="" className={cn('w-px px-2 py-2', className)}>
      <span className="sr-only">Actions</span>
    </th>
  );
}

/**
 * Table cell for the row buttons. It stays in view when the table is wider than the screen.
 * The two layers under it are the solid panel colour and then the row's own colour, so hover and stripes still show.
 */
export function RowActionsCell({
  actions = [],
  alwaysMenu,
  className,
  children,
}: {
  actions?: RowActionList;
  /** Three-dot menu even for one or two actions. */
  alwaysMenu?: boolean;
  className?: string;
  /** In place of `actions`, for a row whose buttons are a component of their own. */
  children?: ReactNode;
}) {
  return (
    <td
      data-row-actions=""
      className={cn(
        'sticky right-0 z-[1] w-px whitespace-nowrap bg-inherit px-2 py-1 align-middle',
        'before:absolute before:inset-0 before:-z-20 before:bg-popover after:absolute after:inset-0 after:-z-10 after:bg-inherit',
        className,
      )}
    >
      {children ?? <RowActions actions={actions} alwaysMenu={alwaysMenu} />}
    </td>
  );
}
