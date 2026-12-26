import { LIST_PAGE_SIZE_OPTIONS } from '@/lib/pagination/serverList';
import type { PayCalculationMode } from '@/lib/hr/payroll/types';
import { appendEmployeeDirectorySearchParams, type EmployeeDirectoryFilterParams } from '@/lib/hr/employeeListQuery';
import { appApi } from '../appApi';

export const HR_EMPLOYEE_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS;

export type HrEmployeeStatus = 'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED' | 'EXITED';

export type HrEmployeeCompensationSnapshot = {
  payTypeName: string;
  payTypeCode: string;
  payTypeMode: PayCalculationMode | null;
  monthlyBasic: number | null;
  dailyRate: number | null;
  components: Array<{ name: string; amount: number; componentKind: string }>;
  totalMonthly: number | null;
  effectiveFrom: string | null;
};

export interface HrEmployee {
  id: string;
  employeeCode: string;
  fullName: string;
  preferredName: string | null;
  email: string | null;
  phone: string | null;
  designation: string | null;
  department: string | null;
  employmentType?: string | null;
  photoUrl: string | null;
  status: HrEmployeeStatus;
  portalEnabled: boolean;
  employeeType: string;
  basicHoursPerDay: number;
  companyId?: string;
  company?: { id: string; name: string; slug: string } | null;
  defaultTiming:
    | {
        dutyStart: string | null;
        dutyEnd: string | null;
        breakStart: string | null;
        breakEnd: string | null;
      }
    | null;
  currentCompensation?: HrEmployeeCompensationSnapshot | null;
}

/** Full employee row for Excel export (all importable master fields). */
export interface HrEmployeeExportRecord {
  id: string;
  employeeCode: string;
  fullName: string;
  preferredName: string | null;
  email: string | null;
  phone: string | null;
  nationality: string | null;
  dateOfBirth: string | Date | null;
  gender: string | null;
  designation: string | null;
  department: string | null;
  employmentType: string | null;
  signatureGroup: string | null;
  hireDate: string | Date | null;
  terminationDate: string | Date | null;
  status: HrEmployeeStatus;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  bloodGroup: string | null;
  portalEnabled: boolean;
  adminNotes: string | null;
  profileExtension: unknown;
  company?: { id: string; name: string; slug: string } | null;
  currentCompensation?: HrEmployeeCompensationSnapshot | null;
}

export interface HrScheduleRow {
  id: string;
  workDate: string;
  status: 'DRAFT' | 'PUBLISHED' | 'LOCKED';
  clientDisplayName?: string | null;
  createdAt: string;
  publishedAt: string | null;
  lockedAt: string | null;
  attendanceRows: number;
  _count: {
    assignments: number;
    absences: number;
  };
}

export interface HrAttendanceOverview {
  month: string;
  monthStats: {
    month: string;
    publishedScheduleDays: number;
    fulfilledScheduleDays: number;
    pendingScheduleDays: number;
    attendanceRowCount: number;
  };
  days: Array<{
    workDate: string | Date;
    kind: 'pending' | 'saved';
    scheduleId: string | null;
    assignmentCount: number;
    attendanceRows: number;
  }>;
}

export type HrAttendanceOverviewParams = {
  /** Calendar month to load (YYYY-MM). Defaults to current month on the server. */
  month: string;
  companyId?: string;
};

export interface HrLeaveStats {
  pendingCount: number;
  /** The first few waiting for a decision, earliest leave first. Dates are YYYY-MM-DD. */
  pendingRequests: Array<{ id: string; employeeName: string; startDate: string; endDate: string }>;
  approvedThisMonth: number;
  onLeaveToday: number;
  employeesOnLeaveStatus: number;
}

export interface HrPendingCompensationEmployee {
  id: string;
  employeeCode: string;
  fullName: string;
  preferredName: string | null;
  designation: string | null;
  attendanceRows: number;
  lastAttendanceDate: string;
}

export interface HrPendingCompensationResponse {
  month: string;
  employees: HrPendingCompensationEmployee[];
}

export type HrPendingCompensationParams = {
  month: string;
};

export interface HrDocumentType {
  id: string;
  name: string;
  slug: string;
  requiresVisaPeriod: boolean;
  requiresExpiry: boolean;
  defaultAlertDaysBeforeExpiry: number;
  isActive: boolean;
  sortOrder: number;
}

export type HrEmployeeTypeSettings = Record<
  'OFFICE_STAFF' | 'HYBRID_STAFF' | 'DRIVER' | 'LABOUR_WORKER',
  {
    basicHoursPerDay: number;
    dutyStart: string;
    dutyEnd: string;
    breakStart: string;
    breakEnd: string;
  }
>;

export interface HrExpertise {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

type HrEmployeesArg = {
  q?: string;
  status?: 'ALL' | HrEmployeeStatus;
  companyId?: string;
};

export type HrEmployeesListParams = EmployeeDirectoryFilterParams & {
  limit: number;
  offset: number;
};

export type HrEmployeesExportParams = Omit<HrEmployeesListParams, 'limit' | 'offset'> & {
  ids?: string[];
};

export type HrEmployeesListResponse = {
  items: HrEmployee[];
  total: number;
  employeeTypes: string[];
  designations?: string[];
  designationBlank?: boolean;
  stats: {
    active: number;
    onLeave: number;
    portalEnabled: number;
  };
};

export const hrApi = appApi.injectEndpoints({
  endpoints: (builder) => ({
    getHrEmployees: builder.query<HrEmployee[], HrEmployeesArg | void>({
      query: (arg) => {
        const params = new URLSearchParams();
        if (arg?.q?.trim()) params.set('q', arg.q.trim());
        if (arg?.status && arg.status !== 'ALL') params.set('status', arg.status);
        if (arg?.companyId?.trim()) params.set('companyId', arg.companyId.trim());
        const query = params.toString();
        return `/hr/employees${query ? `?${query}` : ''}`;
      },
      transformResponse: (r: { data: HrEmployee[] }) => r.data,
      providesTags: (result) =>
        result
          ? [{ type: 'Employee', id: 'LIST' }, ...result.map((employee) => ({ type: 'Employee' as const, id: employee.id }))]
          : [{ type: 'Employee', id: 'LIST' }],
    }),

    getHrEmployeesForExport: builder.query<HrEmployeeExportRecord[], HrEmployeesExportParams | void>({
      query: (params) => {
        const search = new URLSearchParams();
        search.set('forExport', '1');
        appendEmployeeDirectorySearchParams(search, params ?? undefined);
        if (params?.ids?.length) search.set('ids', params.ids.join(','));
        return `/hr/employees?${search.toString()}`;
      },
      transformResponse: (r: { data: HrEmployeeExportRecord[] }) => r.data,
      providesTags: [{ type: 'Employee', id: 'EXPORT' }],
    }),

    bulkImportEmployees: builder.mutation<
      { created: number; updated: number; skipped: number; warnings: string[] },
      { newRows: unknown[]; updateRows: unknown[]; companyId?: string }
    >({
      query: (body) => ({
        url: '/hr/employees/import/bulk',
        method: 'POST',
        body,
      }),
      transformResponse: (r: {
        data: { created: number; updated: number; skipped: number; warnings: string[] };
      }) => r.data,
      invalidatesTags: [
        { type: 'Employee', id: 'LIST' },
        { type: 'Employee', id: 'EXPORT' },
      ],
    }),

    getHrEmployeesPage: builder.query<HrEmployeesListResponse, HrEmployeesListParams>({
      query: ({ limit, offset, ...filters }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(offset));
        params.set('sort', 'code');
        appendEmployeeDirectorySearchParams(params, filters);
        return `/hr/employees?${params.toString()}`;
      },
      transformResponse: (r: { data: HrEmployeesListResponse }) => r.data,
      providesTags: (result) =>
        result
          ? [
              { type: 'Employee', id: 'LIST' },
              ...result.items.map((employee) => ({ type: 'Employee' as const, id: employee.id })),
            ]
          : [{ type: 'Employee', id: 'LIST' }],
    }),

    getHrSchedules: builder.query<HrScheduleRow[], { companyId: string }>({
      query: ({ companyId }) => {
        const params = new URLSearchParams();
        params.set('companyId', companyId);
        return `/hr/schedule?${params.toString()}`;
      },
      transformResponse: (r: { data: HrScheduleRow[] }) => r.data,
      providesTags: (result) =>
        result
          ? [{ type: 'WorkSchedule', id: 'LIST' }, ...result.map((schedule) => ({ type: 'WorkSchedule' as const, id: schedule.id }))]
          : [{ type: 'WorkSchedule', id: 'LIST' }],
    }),

    getHrSchedulesPage: builder.query<
      { items: HrScheduleRow[]; total: number },
      { limit: number; offset: number; companyId: string; q?: string; status?: string }
    >({
      query: ({ limit, offset, companyId, q, status }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(offset));
        params.set('companyId', companyId);
        if (q?.trim()) params.set('q', q.trim());
        if (status && status !== 'ALL') params.set('status', status);
        return `/hr/schedule?${params.toString()}`;
      },
      transformResponse: (r: { data: { items: HrScheduleRow[]; total: number } }) => r.data,
      providesTags: (result) =>
        result
          ? [
              { type: 'WorkSchedule', id: 'LIST' },
              ...result.items.map((schedule) => ({ type: 'WorkSchedule' as const, id: schedule.id })),
            ]
          : [{ type: 'WorkSchedule', id: 'LIST' }],
    }),

    getHrSchedulesForMonth: builder.query<HrScheduleRow[], { month: string; companyId: string }>({
      query: ({ month, companyId }) => {
        const params = new URLSearchParams();
        params.set('month', month);
        params.set('companyId', companyId);
        return `/hr/schedule?${params.toString()}`;
      },
      transformResponse: (r: { data: HrScheduleRow[] }) => r.data,
      providesTags: (result, _error, arg) =>
        result
          ? [
              { type: 'WorkSchedule', id: `MONTH-${arg.month}` },
              ...result.map((schedule) => ({ type: 'WorkSchedule' as const, id: schedule.id })),
            ]
          : [{ type: 'WorkSchedule', id: `MONTH-${arg.month}` }],
    }),

    getHrAttendanceOverview: builder.query<HrAttendanceOverview, HrAttendanceOverviewParams>({
      query: (arg) => {
        const params = new URLSearchParams();
        params.set('month', arg.month);
        if (arg.companyId?.trim()) params.set('companyId', arg.companyId.trim());
        return `/hr/attendance/overview?${params.toString()}`;
      },
      transformResponse: (r: { data: HrAttendanceOverview }) => r.data,
      providesTags: (_result, _error, arg) => [
        { type: 'AttendanceOverview', id: arg.month },
        { type: 'AttendanceOverview', id: 'LIST' },
      ],
    }),

    getHrLeaveStats: builder.query<HrLeaveStats, { companyId?: string } | void>({
      query: (arg) => {
        const params = new URLSearchParams();
        if (arg && typeof arg === 'object' && arg.companyId?.trim()) {
          params.set('companyId', arg.companyId.trim());
        }
        const q = params.toString();
        return q ? `/hr/leave/stats?${q}` : '/hr/leave/stats';
      },
      transformResponse: (r: { data: HrLeaveStats }) => r.data,
      providesTags: [{ type: 'Employee', id: 'LEAVE_STATS' }],
    }),

    getHrPendingCompensation: builder.query<HrPendingCompensationResponse, HrPendingCompensationParams>({
      query: ({ month }) => `/dashboard/pending-compensation?month=${encodeURIComponent(month)}`,
      transformResponse: (r: { data: HrPendingCompensationResponse }) => r.data,
      providesTags: (_result, _error, arg) => [
        { type: 'Employee', id: 'PENDING_COMPENSATION' },
        { type: 'AttendanceOverview', id: arg.month },
      ],
    }),

    getHrDocumentTypes: builder.query<HrDocumentType[], { companyId?: string } | void>({
      query: (arg) => {
        const params = new URLSearchParams();
        if (arg && typeof arg === 'object' && arg.companyId?.trim()) {
          params.set('companyId', arg.companyId.trim());
        }
        const q = params.toString();
        return q ? `/hr/document-types?${q}` : '/hr/document-types';
      },
      transformResponse: (r: { data: HrDocumentType[] }) => r.data,
      providesTags: (result) =>
        result
          ? [{ type: 'HrDocumentType', id: 'LIST' }, ...result.map((item) => ({ type: 'HrDocumentType' as const, id: item.id }))]
          : [{ type: 'HrDocumentType', id: 'LIST' }],
    }),

    getHrEmployeeTypeSettings: builder.query<HrEmployeeTypeSettings, { companyId?: string } | void>({
      query: (arg) => {
        const params = new URLSearchParams();
        if (arg && typeof arg === 'object' && arg.companyId?.trim()) {
          params.set('companyId', arg.companyId.trim());
        }
        const q = params.toString();
        return q ? `/hr/employee-type-settings?${q}` : '/hr/employee-type-settings';
      },
      transformResponse: (r: { data: HrEmployeeTypeSettings }) => r.data,
      providesTags: [{ type: 'HrEmployeeTypeSettings', id: 'SETTINGS' }],
    }),

    getHrExpertises: builder.query<HrExpertise[], { companyId?: string } | void>({
      query: (arg) => {
        const params = new URLSearchParams();
        if (arg && typeof arg === 'object' && arg.companyId?.trim()) {
          params.set('companyId', arg.companyId.trim());
        }
        const q = params.toString();
        return q ? `/hr/expertises?${q}` : '/hr/expertises';
      },
      transformResponse: (r: { data: HrExpertise[] }) => r.data,
      providesTags: (result) =>
        result
          ? [{ type: 'HrExpertise', id: 'LIST' }, ...result.map((item) => ({ type: 'HrExpertise' as const, id: item.id }))]
          : [{ type: 'HrExpertise', id: 'LIST' }],
    }),
  }),
  overrideExisting: true,
});

export const {
  useGetHrEmployeesQuery,
  useGetHrEmployeesPageQuery,
  useGetHrEmployeesForExportQuery,
  useLazyGetHrEmployeesForExportQuery,
  useBulkImportEmployeesMutation,
  useGetHrSchedulesQuery,
  useGetHrSchedulesPageQuery,
  useGetHrSchedulesForMonthQuery,
  useGetHrAttendanceOverviewQuery,
  useGetHrLeaveStatsQuery,
  useGetHrPendingCompensationQuery,
  useGetHrDocumentTypesQuery,
  useGetHrEmployeeTypeSettingsQuery,
  useGetHrExpertisesQuery,
} = hrApi;
