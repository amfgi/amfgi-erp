'use client';

import { Fragment, useState } from 'react';
import { ChevronRight } from 'lucide-react';

import { JobFigure, jobNumberCell, jobTable, jobTableHead, jobTableRow } from '@/components/jobs/details/JobDetailsParts';
import { JobDateRange, JobExportMenu, useJobReportHead } from '@/components/jobs/details/JobExport';
import { materialCard, materialHeading } from '@/components/materials/materialStyles';
import { ListTable } from '@/components/ui/ListTable';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { dayRangeLabel, workmanshipReport, type DayRange } from '@/lib/jobs/jobReports';
import { salaryLeftOutText, salaryProblemText, workedHours, type SalaryProblem } from '@/lib/jobs/jobWorkmanship';
import { formatAmount, formatQuantity } from '@/lib/materials/materialProfile';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import type { Job } from '@/store/api/endpoints/jobs';
import { useGetJobWorkmanshipQuery } from '@/store/hooks';

const hours = (minutes: number) => formatQuantity(workedHours(minutes));

function Salary({ value, problem, estimated }: { value: number | null | undefined; problem?: SalaryProblem; estimated?: boolean }) {
  const currencyCode = useCompanyCurrency();
  if (value == null) return <span className="text-muted-foreground">{salaryProblemText(problem)}</span>;
  return (
    <>
      {formatAmount(value, currencyCode)}
      {estimated ? <span className="block text-xs font-normal text-muted-foreground" title="Payroll has only a monthly figure for this pay type, so the day is a share of it">Estimated</span> : null}
    </>
  );
}

/** Workmanship tab: who worked on the job, when, how long, and for those who may see it at what salary. */
export default function JobWorkmanship({ job, jobIds, scopeNote }: { job: Job; jobIds: string[] | undefined; scopeNote: string | null }) {
  const [range, setRange] = useState<DayRange>({ from: '', to: '' });
  const [openIds, setOpenIds] = useState<string[]>([]);
  const head = useJobReportHead(job);
  const currencyCode = useCompanyCurrency();
  const { currentData: data, isError } = useGetJobWorkmanshipQuery({ jobId: job.id, jobIds, ...range }, { refetchOnMountOrArgChange: 30 });
  const showSalary = data?.showSalary ?? false;
  const columns = showSalary ? 6 : 5;
  const toggle = (id: string) => setOpenIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));
  const leftOut = salaryLeftOutText(data?.totals.employeesWithoutSalary);

  return (
    <section className={cn(materialCard, 'p-3.5')}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2.5 pb-1">
        <h2 className={materialHeading}>Workmanship</h2>
        <div className="flex flex-wrap items-center gap-3">
          <JobDateRange value={range} onChange={setRange} />
          <JobExportMenu
            build={() => workmanshipReport({ ...head, scope: scopeNote }, data!, range)}
            disabled={isError || !data || (data.employees.length === 0 && data.notEntered.length === 0)}
          />
        </div>
      </div>

      {isError ? (
        <p className="px-2.5 py-8 text-center text-sm text-muted-foreground">Could not load the workmanship.</p>
      ) : !data ? (
        <Skeleton className="m-2.5 h-32" />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 px-2.5 pb-3 pt-2 sm:grid-cols-4">
            <JobFigure label="Employees" value={String(data.totals.employees)} />
            <JobFigure label="Hours" value={hours(data.totals.minutes)} />
            <JobFigure label="OT hours" value={hours(data.totals.overtimeMinutes)} hint="Included in hours" />
            {showSalary ? <JobFigure label="Salary" value={formatAmount(data.totals.salary ?? 0, currencyCode)} hint={leftOut ?? 'For the days worked on the job'} /> : null}
          </dl>
          {data.employees.length === 0 ? (
            <p className="border-t border-(--border-soft) px-2.5 py-8 text-center text-sm text-muted-foreground">
              {range.from || range.to ? 'No attendance on this job in these dates.' : 'No attendance on this job yet.'}
            </p>
          ) : (
            <ListTable>
              <table className={jobTable}>
                <thead className={jobTableHead}>
                  <tr>
                    <th>Employee</th>
                    <th>Date</th>
                    <th className="text-right">Days</th>
                    <th className="text-right">Hours</th>
                    <th className="text-right">OT hours</th>
                    {showSalary ? <th className="text-right" title="Salary of the days worked on the job, as payroll pays them">Salary</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {data.employees.map((employee) => {
                    const open = openIds.includes(employee.employeeId);
                    return (
                      <Fragment key={employee.employeeId}>
                        <tr className={cn(jobTableRow, 'cursor-pointer transition-colors hover:bg-muted/40', open && 'bg-muted/40')} onClick={() => toggle(employee.employeeId)}>
                          <td>
                            <button
                              type="button"
                              aria-expanded={open}
                              title={open ? 'Hide days' : 'Show days'}
                              className="-ml-1 inline-flex items-start gap-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={(event) => {
                                event.stopPropagation();
                                toggle(employee.employeeId);
                              }}
                            >
                              <ChevronRight className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
                              <span>
                                <span className="font-medium text-foreground">{employee.name}</span>{' '}
                                <span className="whitespace-nowrap text-xs text-muted-foreground">{employee.code}</span>
                              </span>
                            </button>
                          </td>
                          <td>{dayRangeLabel({ from: employee.firstDay, to: employee.lastDay })}</td>
                          <td className={jobNumberCell}>{employee.dayCount}</td>
                          <td className={jobNumberCell}>{hours(employee.minutes)}</td>
                          <td className={jobNumberCell}>{hours(employee.overtimeMinutes)}</td>
                          {showSalary ? (
                            <td className={cn(jobNumberCell, 'font-semibold')}>
                              <Salary value={employee.salary} problem={employee.salaryProblem} estimated={employee.estimated} />
                              {employee.salary != null && employee.entriesWithoutSalary ? (
                                <span className="block text-xs font-normal text-muted-foreground">{salaryProblemText(employee.salaryProblem)} on some days</span>
                              ) : null}
                            </td>
                          ) : null}
                        </tr>
                        {open ? (
                          <tr>
                            <td colSpan={columns} className="bg-muted/30 px-2.5 pb-2 sm:pl-8">
                              <ListTable>
                                <table className={jobTable} aria-label={`Days of ${employee.name}`}>
                                  <thead className={jobTableHead}>
                                    <tr>
                                      <th>Date</th>
                                      <th>Job</th>
                                      <th className="text-right">Hours</th>
                                      <th className="text-right">OT hours</th>
                                      {showSalary ? <th className="text-right">Salary</th> : null}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {employee.days.map((day, index) => (
                                      <tr key={`${day.date}-${index}`} className={jobTableRow}>
                                        <td className="whitespace-nowrap">{formatDate(day.date)}</td>
                                        <td>{day.jobNumber}</td>
                                        <td className={jobNumberCell}>{hours(day.minutes)}</td>
                                        <td className={jobNumberCell}>{hours(day.overtimeMinutes)}</td>
                                        {showSalary ? (
                                          <td className="text-right tabular-nums">
                                            <Salary value={day.salary} problem={day.salaryProblem} estimated={day.estimated} />
                                            {day.note ? <span className="block text-xs text-muted-foreground">{day.note}</span> : null}
                                          </td>
                                        ) : null}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </ListTable>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot className="font-semibold">
                  <tr className={cn(jobTableRow, 'bg-muted/60')}>
                    <td colSpan={3}>Total</td>
                    <td className={jobNumberCell}>{hours(data.totals.minutes)}</td>
                    <td className={jobNumberCell}>{hours(data.totals.overtimeMinutes)}</td>
                    {showSalary ? <td className={jobNumberCell}>{formatAmount(data.totals.salary ?? 0, currencyCode)}</td> : null}
                  </tr>
                </tfoot>
              </table>
            </ListTable>
          )}
          {data.notEntered.length > 0 ? (
            <div className="mt-3 border-t border-(--border-soft) px-2.5 pt-3">
              <h3 className="text-sm font-medium text-foreground">Attendance not entered</h3>
              <p className="text-xs text-muted-foreground">In the schedule of this job, but without attendance on these dates. Not counted above.</p>
              <ul className="mt-2 space-y-1 text-sm">
                {data.notEntered.map((person) => (
                  <li key={person.employeeId} className="break-words">
                    <span className="font-medium text-foreground">{person.name}</span> <span className="text-xs text-muted-foreground">{person.code}</span>{' '}
                    <span className="text-muted-foreground">{person.dates.map((date) => formatDate(date)).join(', ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
