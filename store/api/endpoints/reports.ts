import type { DashboardOverview } from '@/lib/dashboard/overview';
import type { BatchStocklist } from '@/lib/stock/batchStocklist';

import { appApi } from '../appApi';

interface Material {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  unitCost: number;
  totalValue: number;
}

interface StockValuationResponse {
  summary: {
    totalStockValue: number;
    fifoStockValue: number;
    movingAverageStockValue: number;
    currentStockValue: number;
    preferredMethod: 'FIFO';
    currencyCode?: string;
    prevMonthConsumptionValue: number;
    warehouseMode?: 'REQUIRED' | 'OPTIONAL' | 'DISABLED';
    fallbackWarehouseName?: string | null;
    warehouseCount?: number;
  };
  topMaterialsByValue: Material[];
  topConsumedItems: Material[];
  warehouseBreakdown?: Array<{
    warehouseId: string;
    warehouseName: string;
    materialCount: number;
    stockValue: number;
  }>;
}

interface ConsumptionData {
  month: number;
  year: number;
  totalValue: number;
  itemCount: number;
  items: Material[];
}

interface ConsumptionResponse {
  currentMonth: ConsumptionData | null;
}

export interface InventoryByWarehouseWarehouseCol {
  id: string;
  name: string;
}

export interface InventoryByWarehouseRow {
  materialId: string;
  materialName: string;
  unit: string;
  unitCost: number;
  lastPurchasePrice: number | null;
  companyTotal: number;
  splitTotal: number;
  qtyByWarehouseId: Record<string, number>;
}

export interface InventoryByWarehouseResponse {
  currencyCode?: string;
  warehouseColumns: InventoryByWarehouseWarehouseCol[];
  rows: InventoryByWarehouseRow[];
}

export type BatchStocklistResponse = BatchStocklist & { currencyCode: string };

export interface StockIntegrityRow {
  materialId: string;
  materialName: string;
  unit: string;
  companyTotal: number;
  warehouseTotal: number;
  batchTotal: number;
  warehouseDelta: number;
  batchDelta: number;
  warehouseCount: number;
  openBatchCount: number;
  inactiveWarehouseQty: number;
  batchlessWarehouseQty: number;
  inactiveBatchWarehouseQty: number;
  exceptions: string[];
}

export interface StockIntegrityResponse {
  summary: {
    totalMaterials: number;
    materialsWithExceptions: number;
    warehouseMismatchCount: number;
    batchMismatchCount: number;
    batchlessStockCount: number;
    inactiveWarehouseStockCount: number;
    negativeStockCount: number;
  };
  rows: StockIntegrityRow[];
}

export interface JobProfitabilityRow {
  /** A parent job: its figures are the total with its variations. A variation row has its own figures only. */
  isParentJob: boolean;
  variationCount: number;
  customerId: string;
  customerName: string;
  parentJobId: string;
  parentJobNumber: string;
  variationJobId: string;
  variationJobNumber: string;
  variationDescription: string | null;
  status: string;
  budgetItemCount: number;
  budgetMaterialCount: number;
  budgetMaterialQuantity: number | null;
  budgetMaterialCost: number | null;
  issuedMaterialQuantity: number;
  issuedMaterialCost: number;
  returnedMaterialQuantity: number;
  returnedMaterialCost: number;
  netMaterialQuantity: number;
  netMaterialCost: number;
  /** Items made on the job and delivered to it, left out because their material is already in the cost. */
  madeOnJobCost: number;
  reconcileQuantity: number;
  reconcileCost: number;
  unbudgetedMaterialCount: number;
  unbudgetedMaterialCost: number;
  materialCostVariance: number | null;
  budgetVariancePct: number | null;
  variationJobWorkValue: number | null;
  variationLpoValue: number | null;
  parentJobWorkValue: number | null;
  parentLpoValue: number | null;
  materialMarginAgainstVariationValue: number | null;
  warningCount: number;
}

export interface JobProfitabilityResponse {
  summary: {
    totalVariations: number;
    activeVariations: number;
    customersCovered: number;
    totalBudgetMaterialCost: number;
    totalNetMaterialCost: number;
    overBudgetCount: number;
    withUnbudgetedMaterialCount: number;
    reconcileLinkedCount: number;
  };
  rows: JobProfitabilityRow[];
}

export interface SupplierTraceabilityPartyRef {
  id: string;
  name: string;
}

export interface SupplierTraceabilityJobRef {
  id: string;
  jobNumber: string;
}

export interface SupplierTraceabilityRow {
  batchId: string;
  batchNumber: string;
  receiptNumber: string | null;
  /** Set when the batch came from a warehouse transfer. Supplier and receipt are those it was bought with. */
  warehouseTransfer: { id: string; transferNumber: string } | null;
  supplierId: string | null;
  supplierName: string;
  materialId: string;
  materialName: string;
  unit: string;
  warehouseId: string | null;
  warehouseName: string | null;
  receivedDate: string;
  expiryDate: string | null;
  notes: string | null;
  quantityReceived: number;
  quantityAvailable: number;
  netIssuedQuantity: number;
  issuedQuantity: number;
  returnedQuantity: number;
  unitCost: number;
  receiptCost: number;
  issuedCost: number;
  returnedCost: number;
  jobCount: number;
  customerCount: number;
  dispatchCount: number;
  deliveryNoteCount: number;
  firstIssueDate: string | null;
  firstReturnDate: string | null;
  lastIssueDate: string | null;
  lastActivityDate: string | null;
  jobs: SupplierTraceabilityJobRef[];
  customers: SupplierTraceabilityPartyRef[];
}

export interface SupplierTraceabilityResponse {
  summary: {
    totalBatches: number;
    openBatches: number;
    suppliersCovered: number;
    receiptLinkedCount: number;
    dispatchedBatchCount: number;
    returnedBatchCount: number;
  };
  rows: SupplierTraceabilityRow[];
}

export interface StockExceptionRow {
  id: string;
  category: 'dispatch_override' | 'receipt_adjustment' | 'receipt_cancellation' | 'manual_stock_adjustment';
  categoryLabel: string;
  severity: 'warning' | 'critical';
  occurredAt: string;
  referenceNumber: string;
  materialNames: string[];
  warehouseNames: string[];
  jobNumbers: string[];
  customerNames: string[];
  reason: string | null;
  details: string;
}

export interface StockExceptionsResponse {
  summary: {
    totalEvents: number;
    dispatchOverrideCount: number;
    receiptAdjustmentCount: number;
    receiptCancellationCount: number;
    manualStockAdjustmentCount: number;
    linkedJobsCount: number;
    linkedCustomersCount: number;
  };
  rows: StockExceptionRow[];
}

export interface StockExceptionApprovalRow {
  id: string;
  exceptionType:
    | 'DISPATCH_OVERRIDE'
    | 'RECEIPT_ADJUSTMENT'
    | 'RECEIPT_CANCELLATION'
    | 'RECEIPT_LINE_CORRECTION'
    | 'MANUAL_STOCK_ADJUSTMENT';
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  warehouseNames: string[];
  lineCount: number;
  netQuantity: number | null;
  evidenceType: string | null;
  evidenceReference: string | null;
  sourceSessionId: string | null;
  sourceSessionTitle: string | null;
  requiresDecisionNote: boolean;
  ageHours: number;
  referenceId: string;
  referenceNumber: string | null;
  reason: string;
  payload?: Record<string, unknown> | null;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
  decidedById: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

export interface StockExceptionApprovalsResponse {
  summary: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    pendingOver24h: number;
    manualAdjustmentPendingCount: number;
    dispatchOverridePendingCount: number;
    receiptLineCorrectionPendingCount?: number;
    receiptLineCorrectionApprovedCount?: number;
  };
  rows: StockExceptionApprovalRow[];
}

export interface StockAdjustmentRow {
  id: string;
  referenceId: string;
  referenceNumber: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reason: string;
  evidenceType: string | null;
  evidenceReference: string | null;
  evidenceNotes: string | null;
  createdAt: string;
  createdById: string | null;
  createdByName: string | null;
  decidedAt: string | null;
  decidedById: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  lineCount: number;
  materialNames: string[];
  warehouseNames: string[];
  grossIncreaseQty: number;
  grossDecreaseQty: number;
  netQty: number;
  estimatedNetValue: number;
  appliedIncreaseValue: number | null;
  appliedDecreaseValue: number | null;
  appliedNetValue: number | null;
}

export interface StockAdjustmentsResponse {
  summary: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    warehousesCovered: number;
    requestersCovered: number;
    approversCovered: number;
    grossIncreaseQty: number;
    grossDecreaseQty: number;
    estimatedNetValue: number;
    appliedNetValue: number;
  };
  rows: StockAdjustmentRow[];
}

export interface StockCountSessionReportRow {
  id: string;
  title: string;
  warehouseId: string;
  warehouseName: string;
  status: 'DRAFT' | 'ADJUSTMENT_PENDING' | 'ADJUSTMENT_APPROVED' | 'ADJUSTMENT_REJECTED' | 'CANCELLED';
  statusLabel: string;
  evidenceReference: string | null;
  linkedAdjustmentApprovalId: string | null;
  linkedAdjustmentReferenceNumber: string | null;
  linkedAdjustmentStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | null;
  linkedAdjustmentDecisionNote: string | null;
  currentRevision: number;
  lineCount: number;
  varianceLineCount: number;
  grossExcessQty: number;
  grossShortageQty: number;
  netVarianceQty: number;
  estimatedNetValue: number;
  createdByName: string | null;
  reviewedByName: string | null;
  createdAt: string;
  updatedAt: string;
  reviewedAt: string | null;
  approvalHours: number | null;
}

export interface StockCountSessionMaterialReportRow {
  materialId: string;
  materialName: string;
  unit: string;
  sessionCount: number;
  varianceSessionCount: number;
  grossExcessQty: number;
  grossShortageQty: number;
  netVarianceQty: number;
  estimatedNetValue: number;
  latestSessionAt: string;
}

export interface StockCountSessionWarehouseReportRow {
  warehouseId: string;
  warehouseName: string;
  totalSessions: number;
  varianceSessionCount: number;
  draftCount: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  grossExcessQty: number;
  grossShortageQty: number;
  netVarianceQty: number;
  estimatedNetValue: number;
  avgApprovalHours: number | null;
  latestSessionAt: string;
}

export interface StockCountSessionsReportResponse {
  summary: {
    totalSessions: number;
    draftCount: number;
    pendingAdjustmentCount: number;
    approvedAdjustmentCount: number;
    rejectedAdjustmentCount: number;
    cancelledCount: number;
    warehousesCovered: number;
    linkedAdjustmentCount: number;
    recountCount: number;
    avgApprovalHours: number | null;
    varianceSessionCount: number;
    totalVarianceLines: number;
    grossExcessQty: number;
    grossShortageQty: number;
    netVarianceQty: number;
    estimatedNetValue: number;
  };
  rows: StockCountSessionReportRow[];
  warehouseRows: StockCountSessionWarehouseReportRow[];
  materialRows: StockCountSessionMaterialReportRow[];
}

export const reportsApi = appApi.injectEndpoints({
  endpoints: (builder) => ({
    getDashboardOverview: builder.query<DashboardOverview, void>({
      query: () => '/dashboard/overview',
      transformResponse: (r: { data: DashboardOverview }) => r.data,
      providesTags: ['Job', 'Customer', 'Supplier', 'ReceiptEntry'],
    }),

    getStockValuation: builder.query<StockValuationResponse, void>({
      query: () => '/reports/stock-valuation',
      transformResponse: (r: { data: StockValuationResponse }) => r.data,
      providesTags: ['StockValuation', 'Material'],
    }),

    getConsumption: builder.query<ConsumptionResponse, void>({
      query: () => '/reports/consumption',
      transformResponse: (r: { data: ConsumptionResponse }) => r.data,
      providesTags: ['Consumption'],
    }),

    getJobProfitability: builder.query<JobProfitabilityResponse, void>({
      query: () => '/reports/job-profitability',
      transformResponse: (r: { data: JobProfitabilityResponse }) => r.data,
      providesTags: ['JobProfitability', 'Job', 'Customer', 'Transaction'],
    }),

    getSupplierTraceability: builder.query<SupplierTraceabilityResponse, void>({
      query: () => '/reports/supplier-traceability',
      transformResponse: (r: { data: SupplierTraceabilityResponse }) => r.data,
      providesTags: ['SupplierTraceability', 'Supplier', 'StockBatch', 'Transaction', 'Customer', 'Job'],
    }),

    getInventoryByWarehouse: builder.query<InventoryByWarehouseResponse, void>({
      query: () => '/reports/inventory-by-warehouse',
      transformResponse: (r: { data: InventoryByWarehouseResponse }) => r.data,
      providesTags: ['Material', 'Warehouse'],
    }),

    getInventoryByWarehousePage: builder.query<
      InventoryByWarehouseResponse & { total: number },
      { limit: number; offset: number; search?: string; warehouseId?: string; asOf?: string }
    >({
      query: ({ limit, offset, search, warehouseId, asOf }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(offset));
        if (search?.trim()) params.set('search', search.trim());
        if (warehouseId && warehouseId !== 'all') params.set('warehouseId', warehouseId);
        if (asOf) params.set('asOf', asOf);
        return `/reports/inventory-by-warehouse?${params.toString()}`;
      },
      transformResponse: (r: {
        data: InventoryByWarehouseResponse & { items?: InventoryByWarehouseRow[]; total?: number };
      }) => {
        const data = r.data;
        if (data.items) {
          return {
            currencyCode: data.currencyCode,
            warehouseColumns: data.warehouseColumns,
            rows: data.items,
            total: data.total ?? data.items.length,
          };
        }
        return { ...data, total: data.rows.length };
      },
      providesTags: ['Material', 'Warehouse'],
    }),

    getBatchStocklist: builder.query<BatchStocklistResponse, { search?: string; warehouseId?: string }>({
      query: ({ search, warehouseId }) => {
        const params = new URLSearchParams();
        if (search?.trim()) params.set('search', search.trim());
        if (warehouseId && warehouseId !== 'all') params.set('warehouseId', warehouseId);
        return `/reports/inventory-by-warehouse/batches?${params.toString()}`;
      },
      transformResponse: (r: { data: BatchStocklistResponse }) => r.data,
      providesTags: ['Material', 'StockBatch', 'Warehouse'],
    }),

    getStockIntegrity: builder.query<StockIntegrityResponse, void>({
      query: () => '/reports/stock-integrity',
      transformResponse: (r: { data: StockIntegrityResponse }) => r.data,
      providesTags: ['StockIntegrity', 'Material', 'StockBatch', 'Warehouse'],
    }),

    getStockIntegrityPage: builder.query<
      StockIntegrityResponse & { total: number },
      { limit: number; offset: number; search?: string; filter?: string }
    >({
      query: ({ limit, offset, search, filter }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(offset));
        if (search?.trim()) params.set('search', search.trim());
        if (filter && filter !== 'all') params.set('filter', filter);
        return `/reports/stock-integrity?${params.toString()}`;
      },
      transformResponse: (r: {
        data: StockIntegrityResponse & { items?: StockIntegrityRow[]; total?: number };
      }) => {
        const data = r.data;
        if (data.items) {
          return { summary: data.summary, rows: data.items, total: data.total ?? data.items.length };
        }
        return { ...data, total: data.rows.length };
      },
      providesTags: ['StockIntegrity', 'Material', 'StockBatch', 'Warehouse'],
    }),

    getStockExceptions: builder.query<StockExceptionsResponse, void>({
      query: () => '/reports/stock-exceptions',
      transformResponse: (r: { data: StockExceptionsResponse }) => r.data,
      providesTags: ['Transaction', 'StockBatch', 'ReceiptEntry', 'StockIntegrity', 'StockExceptionApproval'],
    }),

    getStockExceptionApprovals: builder.query<
      StockExceptionApprovalsResponse,
      { status?: 'PENDING' | 'APPROVED' | 'REJECTED' } | void
    >({
      query: (params) => {
        const searchParams = new URLSearchParams();
        if (params && 'status' in params && params.status) {
          searchParams.set('status', params.status);
        }
        const query = searchParams.toString();
        return `/stock-exception-approvals${query ? `?${query}` : ''}`;
      },
      transformResponse: (r: { data: StockExceptionApprovalsResponse }) => r.data,
      providesTags: ['StockExceptionApproval'],
    }),

    getStockAdjustments: builder.query<StockAdjustmentsResponse, void>({
      query: () => '/reports/stock-adjustments',
      transformResponse: (r: { data: StockAdjustmentsResponse }) => r.data,
      providesTags: ['StockExceptionApproval', 'Transaction', 'StockBatch', 'Warehouse', 'Material'],
    }),

    getStockCountSessionsReport: builder.query<StockCountSessionsReportResponse, void>({
      query: () => '/reports/stock-count-sessions',
      transformResponse: (r: { data: StockCountSessionsReportResponse }) => r.data,
      providesTags: ['StockCountSession', 'StockExceptionApproval', 'Warehouse', 'Material'],
    }),

    getMonthlyJobSummary: builder.query<
      import('@/lib/reports/monthlyJobSummary').MonthlyJobSummaryReport,
      {
        from?: string | null;
        to?: string | null;
        groupBy?: 'parent' | 'variation';
        materialLabel?: 'name' | 'external';
        includeConsumption?: boolean;
        includeProduction?: boolean;
        includeCosting?: boolean;
        includeWorkHours?: boolean;
      }
    >({
      query: (params) => {
        const searchParams = new URLSearchParams();
        if (params.from) searchParams.set('from', params.from);
        if (params.to) searchParams.set('to', params.to);
        if (params.groupBy) searchParams.set('groupBy', params.groupBy);
        if (params.materialLabel) searchParams.set('materialLabel', params.materialLabel);
        if (params.includeConsumption === false) searchParams.set('includeConsumption', 'false');
        if (params.includeProduction === false) searchParams.set('includeProduction', 'false');
        if (params.includeCosting === false) searchParams.set('includeCosting', 'false');
        if (params.includeWorkHours === false) searchParams.set('includeWorkHours', 'false');
        return `/reports/monthly-job-summary?${searchParams.toString()}`;
      },
      transformResponse: (r: { data: import('@/lib/reports/monthlyJobSummary').MonthlyJobSummaryReport }) => r.data,
      providesTags: ['Job', 'Transaction', 'Material'],
    }),

    getMaterialConsumption: builder.query<
      import('@/lib/reports/materialConsumption').MaterialConsumptionReport,
      {
        from?: string | null;
        to?: string | null;
        materialLabel?: 'name' | 'external';
      }
    >({
      query: (params) => {
        const searchParams = new URLSearchParams();
        if (params.from) searchParams.set('from', params.from);
        if (params.to) searchParams.set('to', params.to);
        if (params.materialLabel) searchParams.set('materialLabel', params.materialLabel);
        return `/reports/material-consumption?${searchParams.toString()}`;
      },
      transformResponse: (r: {
        data: import('@/lib/reports/materialConsumption').MaterialConsumptionReport;
      }) => r.data,
      providesTags: ['Consumption', 'Transaction', 'Material'],
    }),

    updateStockExceptionApproval: builder.mutation<
      {
        id: string;
        status: 'APPROVED' | 'REJECTED';
        decidedById: string | null;
        decidedByName: string | null;
        decidedAt: string | null;
        decisionNote: string | null;
      },
      { id: string; status: 'APPROVED' | 'REJECTED'; decisionNote?: string }
    >({
      query: ({ id, ...body }) => ({
        url: `/stock-exception-approvals/${encodeURIComponent(id)}`,
        method: 'PATCH',
        body,
      }),
      transformResponse: (r: {
        data: {
          id: string;
          status: 'APPROVED' | 'REJECTED';
          decidedById: string | null;
          decidedByName: string | null;
          decidedAt: string | null;
          decisionNote: string | null;
        };
      }) => r.data,
      invalidatesTags: ['StockExceptionApproval', 'StockCountSession', 'Transaction', 'ReceiptEntry', 'StockBatch'],
    }),
  }),
});

export const {
  useGetDashboardOverviewQuery,
  useGetStockValuationQuery,
  useGetConsumptionQuery,
  useGetJobProfitabilityQuery,
  useGetSupplierTraceabilityQuery,
  useGetInventoryByWarehouseQuery,
  useGetInventoryByWarehousePageQuery,
  useGetBatchStocklistQuery,
  useLazyGetBatchStocklistQuery,
  useGetStockIntegrityQuery,
  useGetStockIntegrityPageQuery,
  useGetStockExceptionsQuery,
  useGetStockExceptionApprovalsQuery,
  useGetStockAdjustmentsQuery,
  useGetStockCountSessionsReportQuery,
  useLazyGetMonthlyJobSummaryQuery,
  useLazyGetMaterialConsumptionQuery,
  useUpdateStockExceptionApprovalMutation,
} = reportsApi;
