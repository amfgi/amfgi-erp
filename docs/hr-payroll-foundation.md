# HR payroll foundation — operations guide

This document describes how to use the payroll **foundation** features (pay types, compensation, leave, attendance snapshots). Months are finalized and paid on the **Salary** page. Payslip print is not available.

## Recommended daily order

1. **Employee type timings** (`/hr/settings/employee-types`) — set `basicHoursPerDay` and duty windows *before* creating attendance for a period (e.g. Ramadan 7h, then back to 9h).
2. **Schedule** — publish the day; mark **day absences** on the schedule screen if needed.
3. **Attendance day sheet** — create or edit rows; save; **Submit day** then **Approve day** when ready.
4. **Leave** — employees submit via `/me/leave`; HR approves at `/hr/leave` (syncs to attendance as DRAFT leave rows).

## Pay types and compensation

- **Pay types** (`/hr/settings/pay-types`, requires `hr.payroll.settings`): four seeded **system** templates (read-only). Use **Add pay type** or **Clone to customize** for company-specific types; **Edit** / **Delete** custom types only (not assigned to any employee compensation).
- **Employee compensation** (employee profile → Compensation tab): assign pay type, monthly basic, allowance, daily rate, effective from date.

## Attendance fields used by payroll (later)

| Field | Purpose |
|-------|---------|
| `basicHours` | Snapshotted per row when created/saved |
| `leaveType` | ANNUAL, SICK, EMERGENCY, ONE_DAY when status is LEAVE |
| `workflowStatus` | Only APPROVED rows should count in payroll preview |
| `status` | ABSENT = unpaid deduction (office scheme); paid leave types do not deduct |

## Leave balance

HR sets annual entitlement per employee/year under **Leave → Annual balances**. Approving annual or one-day leave consumes balance unless HR uses override approve.

## Payroll preview

- **Route:** `/hr/payroll/preview` (requires `hr.payroll.compensation`).
- Uses **approved** attendance rows only for the selected month; draft rows are shown as a warning.
- Resolves the compensation record effective during that month and runs `calculatePayLine`.
- **Export Excel** downloads all rows (included and skipped) for the selected month.

## Salary page (`/hr/payroll/runs`)

Requires `hr.payroll.compensation`. Any month that is over and has attendance can be finalized, older ones too, one whole month at a time.

- **Finalize month** posts one journal entry. Office and hybrid staff: debit `Staff Related Cost:Staff Salary:<name>`. Labour and drivers: debit `Cost of Goods Sold:Labour Salary:<name>` and `Labour Wages(OT) Direct:<name>`. Everyone: credit `Salary Payable:<name>`. Open advances are cut: debit `Salary Payable:<name>`, credit `Staff Advance:<name>`.
- A fine above the month's pay, or in a month without pay, is not lost: finalizing moves the rest to the next month that is not finalized (`lib/hr/payroll/carryFines.ts`). Cancelling the month leaves it there.
- **Pay** posts debit `Salary Payable:<name>`, credit petty cash or bank. It can be partial.
- A payment or a month can be cancelled; its entry is reversed. Cancel the payments before the month. A cancelled month can be finalized again.
- **Advances** (employee details) post debit `Staff Advance:<name>`, credit petty cash, bank or Opening Balance Equity.
- Employee accounts are made and renamed by `lib/accounting/employeeLedgers.ts`. Names and amounts are shown only with compensation permission.

## WPS export (later)

Bank transfer (WPS) files need employee IBAN and bank fields on the employee profile — not in scope yet.

## Calculator library (developers)

`lib/hr/payroll/calculatePayLine.ts` implements the four seeded pay type modes. Preview builder: `lib/hr/payroll/buildPayPreview.ts`. Unit tests: `__tests__/lib/hr/payroll/calculatePayLine.test.ts`.

## Backfill script

After migrating schema, run:

```bash
npx tsx scripts/backfill-attendance-basic-hours.ts
```

Requires `DATABASE_URL` in the environment.
