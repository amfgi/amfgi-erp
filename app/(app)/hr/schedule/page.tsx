'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import toast from 'react-hot-toast';

import HrCompanySearchSelect, { useHrAccessibleCompanies } from '@/components/hr/HrCompanySearchSelect';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import Modal from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/skeleton/TableSkeleton';
import { resolveDefaultHrCompanyId, writeHrPreferredCompanyId } from '@/lib/hr/hrCompanyPreference';
import { cn } from '@/lib/utils';
import { useGetHrSchedulesForMonthQuery } from '@/store/api/endpoints/hr';

async function readApiEnvelope<T>(res: Response) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as { success?: boolean; data?: T; error?: string };
  } catch {
    return null;
  }
}

function currentMonthYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

function monthFromSearchParams(searchParams: URLSearchParams | null) {
  const raw = searchParams?.get('month')?.trim().slice(0, 7) ?? '';
  return /^\d{4}-\d{2}$/.test(raw) ? raw : '';
}

function workDateFromSearchParams(searchParams: URLSearchParams | null) {
  const raw = searchParams?.get('workDate')?.trim().slice(0, 10) ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

function buildScheduleSearchParams(input: {
  month: string;
  companyId: string;
  workDate?: string;
}): URLSearchParams {
  const params = new URLSearchParams();
  if (input.month.trim()) params.set('month', input.month.trim());
  if (input.companyId.trim()) params.set('companyId', input.companyId.trim());
  if (input.workDate?.trim()) params.set('workDate', input.workDate.trim());
  return params;
}

function scheduleDayHref(workDateYmd: string, companyId: string) {
  const params = new URLSearchParams();
  if (companyId.trim()) params.set('companyId', companyId.trim());
  const query = params.toString();
  return query ? `/hr/schedule/${workDateYmd}?${query}` : `/hr/schedule/${workDateYmd}`;
}

function scheduleListHref(input: { month?: string; companyId: string; workDate?: string }) {
  const params = buildScheduleSearchParams({
    month: input.month ?? '',
    companyId: input.companyId,
    workDate: input.workDate,
  });
  const query = params.toString();
  return query ? `/hr/schedule?${query}` : '/hr/schedule';
}

function formatDateLabel(ymd: string) {
  try {
    return new Date(`${ymd.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return ymd;
  }
}

function formatMonthLabel(monthYmd: string) {
  try {
    const [year, month] = monthYmd.split('-');
    return new Date(Number(year), Number(month) - 1, 1).toLocaleDateString('en-GB', {
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return monthYmd;
  }
}

function workflowBadgeClasses(row: {
  status: string;
  attendanceRows: number;
}) {
  const attendanceReady = row.attendanceRows > 0;
  if (row.status === 'LOCKED') {
    return 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300';
  }
  if (row.status === 'PUBLISHED') {
    return attendanceReady
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
      : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-800 dark:text-cyan-300';
  }
  return 'border-border bg-muted/50 text-muted-foreground';
}

export default function HrScheduleListPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const linkedWorkDate = workDateFromSearchParams(searchParams);
  const linkedMonth = monthFromSearchParams(searchParams);
  const linkedCompanyId = searchParams.get('companyId')?.trim() ?? '';
  const { data: session, status } = useSession();
  const { options: companyOptions } = useHrAccessibleCompanies();
  const [month, setMonth] = useState(() => linkedMonth || linkedWorkDate.slice(0, 7) || currentMonthYmd());
  const [companyId, setCompanyId] = useState(linkedCompanyId);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createDate, setCreateDate] = useState(todayYmd());
  const [creating, setCreating] = useState(false);

  const isSA = session?.user?.isSuperAdmin ?? false;
  const perms = (session?.user?.permissions ?? []) as string[];
  const canView = isSA || perms.includes('hr.schedule.view');
  const canEdit = isSA || perms.includes('hr.schedule.edit');

  useEffect(() => {
    if (linkedMonth) setMonth(linkedMonth);
    else if (linkedWorkDate) setMonth(linkedWorkDate.slice(0, 7));
  }, [linkedMonth, linkedWorkDate]);

  useEffect(() => {
    if (linkedCompanyId) setCompanyId(linkedCompanyId);
  }, [linkedCompanyId]);

  useEffect(() => {
    if (companyOptions.length === 0) return;
    setCompanyId((current) => {
      if (current && companyOptions.some((option) => option.id === current)) return current;
      return resolveDefaultHrCompanyId(
        companyOptions.map((option) => option.id),
        session?.user?.activeCompanyId,
      );
    });
  }, [companyOptions, session?.user?.activeCompanyId]);

  useEffect(() => {
    if (linkedWorkDate) setCreateDate(linkedWorkDate);
  }, [linkedWorkDate]);

  const setCompanyFilter = useCallback((nextCompanyId: string) => {
    setCompanyId(nextCompanyId);
    writeHrPreferredCompanyId(nextCompanyId || null);
  }, []);

  useEffect(() => {
    if (companyOptions.length > 0 && !companyId) return;
    const params = buildScheduleSearchParams({
      month,
      companyId,
      workDate: linkedWorkDate || undefined,
    });
    const next = params.toString();
    const current =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search).toString() : searchParams.toString();
    const href = next ? `/hr/schedule?${next}` : '/hr/schedule';
    if (next !== current) {
      router.replace(href, { scroll: false });
    }
  }, [month, companyId, linkedWorkDate, router, searchParams, companyOptions.length]);

  const {
    data: schedulesData,
    isLoading,
    isFetching,
    isUninitialized,
    isError,
    refetch,
  } = useGetHrSchedulesForMonthQuery(
    { month, companyId },
    { skip: !canView || !companyId },
  );
  const schedules = schedulesData ?? [];
  const schedulesAwaiting = isAwaitingFirstResult({
    data: schedulesData,
    isLoading,
    isFetching,
    isUninitialized,
    isError,
    sessionLoading: status === 'loading',
    skipped: !canView || !companyId,
  });
  const refreshing = isFetching && schedulesData != null;

  const openCreateModal = () => {
    setCreateDate(linkedWorkDate || todayYmd());
    setCreateModalOpen(true);
  };

  const createSchedule = async () => {
    const ymd = createDate.trim();
    if (!companyId) {
      toast.error('Select a company');
      return;
    }
    if (!ymd) {
      toast.error('Choose a work date');
      return;
    }
    setCreating(true);
    const res = await fetch('/api/hr/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workDate: ymd, companyId }),
    });
    const json = await readApiEnvelope<{ id: string; workDate: string }>(res);
    setCreating(false);
    if (!res.ok || !json?.success) {
      toast.error(json?.error ?? 'Failed to create schedule');
      return;
    }
    toast.success('Schedule draft created');
    setCreateModalOpen(false);
    const createdMonth = ymd.slice(0, 7);
    if (createdMonth !== month) setMonth(createdMonth);
    await refetch();
    router.push(scheduleListHref({ month: createdMonth, companyId, workDate: ymd }));
  };

  if (status !== 'loading' && !canView) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <Alert>
          <AlertDescription>You do not have permission to view HR schedules.</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="flex w-full min-w-0 flex-col gap-4 border-b border-border pb-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">HR planning</p>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Schedule planning</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Day schedules for the selected month. Create a draft, plan teams, then hand off to attendance.
          </p>
        </div>
        {canEdit ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <Button type="button" size="sm" onClick={openCreateModal}>
              Create schedule draft
            </Button>
          </div>
        ) : null}
      </header>

      {linkedWorkDate ? (
        <Alert className="border-cyan-500/30 bg-cyan-500/10">
          <AlertDescription className="text-cyan-950 dark:text-cyan-100">
            Linked to <strong>{formatDateLabel(linkedWorkDate)}</strong>. <strong>Double-click</strong> that row to open
            it, or create a new draft for the date.
          </AlertDescription>
        </Alert>
      ) : null}

      <section className="overflow-hidden rounded-lg border border-border bg-card shadow-sm">
        <div className="flex flex-col gap-4 border-b border-border px-5 py-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="text-lg font-semibold text-foreground">Schedule register</h2>
            <p className="text-sm text-muted-foreground">
              {schedules.length} schedule{schedules.length === 1 ? '' : 's'} in {formatMonthLabel(month)}
              {refreshing ? ' · refreshing…' : ''}
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-end">
            <HrCompanySearchSelect
              value={companyId}
              onChange={setCompanyFilter}
              required
              label="Company"
              className="min-w-56"
            />
            <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
              <label htmlFor="schedule-list-month" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Month
              </label>
              <Input
                id="schedule-list-month"
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="h-10 w-full min-w-42 sm:w-auto"
              />
            </div>
          </div>
        </div>

        {schedulesAwaiting ? (
          <div className="overflow-x-auto">
            <table className="min-w-[980px] w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/50">
                <tr>
                  {['Date', 'Workflow', 'Teams', 'Absences', 'Attendance'].map((h) => (
                    <th
                      key={h}
                      className="px-5 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground first:pl-5 last:pr-5"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <TableSkeleton rows={6} columns={5} />
              </tbody>
            </table>
          </div>
        ) : !companyId ? (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground">
            Select a company to load schedules.
          </div>
        ) : schedules.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground">
            No schedules for {formatMonthLabel(month)}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-[980px] w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/50">
                <tr>
                  <th className="px-5 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Date</th>
                  <th className="px-5 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Workflow</th>
                  <th className="px-5 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Teams</th>
                  <th className="px-5 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Absences</th>
                  <th className="px-5 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Attendance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-muted-foreground">
                {schedules.map((row) => {
                  const workDateYmd = row.workDate.slice(0, 10);
                  const attendanceReady = row.attendanceRows > 0;
                  const isLinkedRow = linkedWorkDate === workDateYmd;
                  const workflowLabel =
                    row.status === 'LOCKED'
                      ? 'Locked'
                      : row.status === 'PUBLISHED'
                        ? attendanceReady
                          ? 'Published and handed to attendance'
                          : 'Published, waiting for attendance'
                        : 'Draft planning in progress';

                  return (
                    <tr
                      key={row.id}
                      data-nav-href={scheduleDayHref(workDateYmd, companyId)}
                      onDoubleClick={() => router.push(scheduleDayHref(workDateYmd, companyId))}
                      title="Double-click to open"
                      className={cn(
                        'cursor-pointer select-none transition-colors hover:bg-muted/40',
                        isLinkedRow && 'bg-muted/25',
                      )}
                    >
                      <td className="px-5 py-4">
                        <p className="font-medium text-foreground">{formatDateLabel(workDateYmd)}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{workDateYmd}</p>
                      </td>
                      <td className="px-5 py-4">
                        <Badge variant="outline" className={cn('font-medium', workflowBadgeClasses(row))}>
                          {row.status}
                        </Badge>
                        <p className="mt-2 text-xs text-muted-foreground">{workflowLabel}</p>
                      </td>
                      <td className="px-5 py-4 tabular-nums">{row._count.assignments}</td>
                      <td className="px-5 py-4 tabular-nums">{row._count.absences}</td>
                      <td className="px-5 py-4">
                        <span
                          className={
                            attendanceReady
                              ? 'font-medium text-emerald-600 dark:text-emerald-300'
                              : 'font-medium text-amber-700 dark:text-amber-300'
                          }
                        >
                          {row.attendanceRows}
                        </span>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {attendanceReady ? 'Rows available' : 'Not generated yet'}
                        </p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="Create schedule draft"
        description="Choose the work date for the new schedule."
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => setCreateModalOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="button" disabled={creating} onClick={() => void createSchedule()}>
              {creating ? 'Creating…' : 'Create draft'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <HrCompanySearchSelect
            value={companyId}
            onChange={setCompanyFilter}
            required
            label="Company"
          />
          <div className="space-y-2">
            <label htmlFor="schedule-create-date" className="text-sm font-medium text-foreground">
              Work date
            </label>
            <Input
              id="schedule-create-date"
              type="date"
              value={createDate}
              onChange={(e) => setCreateDate(e.target.value)}
              className="h-11 w-full text-base sm:text-sm"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
