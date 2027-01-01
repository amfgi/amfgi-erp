import { LIST_PAGE_SIZE_OPTIONS } from '@/lib/pagination/serverList';
import { appApi } from '../appApi';

export const TRANSFER_LEDGER_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS;
export const WAREHOUSE_TRANSFER_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS;

interface BatchConsumption {
  batchId: string;
  batchNumber: string;
  quantityFromBatch: number;
  unitCost: number;
  costAmount: number;
}

interface Transaction {
  id: string;
  companyId: string;
  type: 'STOCK_IN' | 'STOCK_OUT' | 'RETURN' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'REVERSAL' | 'ADJUSTMENT';
  materialId: string;
  warehouseId?: string | null;
  warehouse?: { id: string; name: string } | null;
  quantity: number;
  jobId?: string;
  batchesUsed?: BatchConsumption[];
  totalCost: number;
  averageCost: number;
  performedBy: string;
  performedByName?: string | null;
  material?: { name: string; unit: string } | null;
  job?: { jobNumber: string } | null;
  date: string | Date;
  notes?: string;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

interface AddTransactionPayload {
  type: 'STOCK_OUT' | 'RETURN';
  materialId: string;
  quantity: number;
  warehouseId?: string;
  jobId?: string;
  delta?: number;
  notes?: string;
}

interface TransferPayload {
  sourceCompanyId?: string;
  sourceWarehouseId?: string;
  materialId: string;
  quantity: number;
  quantityUomId?: string;
  destinationCompanyId: string;
  destinationWarehouseId?: string;
  destinationWarehouse?: string;
  notes?: string;
  date?: string;
}

interface TransferResult {
  transferredQty: number;
  materialName: string;
  sourceCompany: string;
  destinationCompany: string;
  destMaterialId: string;
}

type BatchTransactionPayload = Record<string, unknown>;

function extractBatchMaterialIds(arg: BatchTransactionPayload | undefined): string[] {
  if (!arg) return [];
  const ids = new Set<string>();

  const lines = Array.isArray(arg.lines) ? arg.lines : [];
  for (const line of lines) {
    if (
      line &&
      typeof line === 'object' &&
      'materialId' in line &&
      typeof (line as { materialId?: unknown }).materialId === 'string'
    ) {
      ids.add((line as { materialId: string }).materialId);
    }
  }

  const materialUpdates = Array.isArray(arg.materialUpdates) ? arg.materialUpdates : [];
  for (const update of materialUpdates) {
    if (
      update &&
      typeof update === 'object' &&
      'materialId' in update &&
      typeof (update as { materialId?: unknown }).materialId === 'string'
    ) {
      ids.add((update as { materialId: string }).materialId);
    }
  }

  return [...ids];
}

type DispatchEntryResponse = {
  exists: boolean;
  lines: Array<Record<string, unknown>>;
  transactionIds: string[];
  notes: string;
};

export type DispatchRevisionLineDto = {
  transactionId: string;
  materialId: string;
  materialName: string;
  materialUnit: string;
  warehouseId: string | null;
  warehouseName: string | null;
  quantityBase: number;
  returnQtyBase: number;
};

export type DispatchEntryRevisionRow = {
  id: string;
  postingDateKey: string;
  source: string;
  action: string;
  actorUserId: string | null;
  actorName: string;
  linesBefore: unknown;
  linesAfter: unknown;
  changeSummary: unknown;
  notesSnippet: string | null;
  createdAt: string;
};

export interface TransferLedgerItem {
  id: string;
  type: 'TRANSFER_IN' | 'TRANSFER_OUT';
  direction: 'IN' | 'OUT';
  materialId: string;
  materialName: string;
  unit: string;
  quantity: number;
  warehouseId?: string | null;
  warehouseName?: string | null;
  counterpartCompanySlug?: string | null;
  counterpartCompanyName?: string | null;
  notes?: string | null;
  date: string | Date;
  createdAt?: string | Date;
  performedBy: string;
}

interface WarehouseTransferHeader {
  id: string;
  /** Shown number, such as WT-0001. */
  transferNumber: string;
  date: string | Date;
  sourceWarehouseId: string | null;
  sourceWarehouseName: string;
  destinationWarehouseId: string | null;
  destinationWarehouseName: string;
  notes: string | null;
  createdByName: string | null;
  createdAt: string | Date;
}

/** One transfer in the list, whatever the number of materials on it. */
export interface WarehouseTransferLedgerItem extends WarehouseTransferHeader {
  itemsCount: number;
  /** The first few materials. */
  materials: Array<{ name: string; quantity: number; unit: string }>;
}

export interface WarehouseTransferDetail extends WarehouseTransferHeader {
  company: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    letterheadUrl: string | null;
    trn: string | null;
  };
  lines: Array<{
    id: string;
    materialId: string;
    materialName: string;
    /** As typed on the transfer. */
    quantity: number;
    unit: string;
    baseQuantity: number;
    baseUnit: string;
  }>;
}

export interface WarehouseTransferPageQuery {
  limit: number;
  offset: number;
  search?: string;
  sourceWarehouseId?: string;
  destinationWarehouseId?: string;
  from?: string;
  to?: string;
}

export function warehouseTransferPageParams(query: WarehouseTransferPageQuery) {
  const params = new URLSearchParams({ limit: String(query.limit), offset: String(query.offset) });
  for (const key of ['search', 'sourceWarehouseId', 'destinationWarehouseId', 'from', 'to'] as const) {
    const value = query[key]?.trim();
    if (value) params.set(key, value);
  }
  return params.toString();
}

export interface WarehouseTransferLinePayload {
  materialId: string;
  quantity: number;
  quantityUomId?: string;
}

export interface WarehouseTransferBatchPayload {
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  lines: WarehouseTransferLinePayload[];
  notes?: string;
  date?: string;
}

interface WarehouseTransferSingleResult {
  transferredQty: number;
  materialName: string;
  sourceWarehouse: string;
  destinationWarehouse: string;
  transferOutId: string;
  transferInId: string;
  transferGroupId: string;
  transferNumber: string | null;
}

export interface WarehouseTransferBatchResult {
  transferGroupId: string;
  transferNumber: string | null;
  sourceWarehouse: string;
  destinationWarehouse: string;
  lineCount: number;
  lines: Array<{
    materialId: string;
    materialName: string;
    transferredQty: number;
    transferOutId: string;
    transferInId: string;
  }>;
}

export type WarehouseTransferResult = WarehouseTransferSingleResult | WarehouseTransferBatchResult;

export interface NonStockReconcileMaterial {
  id: string;
  name: string;
  unit: string;
  warehouse?: string | null;
  warehouseId?: string | null;
  currentStock: number;
  allowNegativeConsumption: boolean;
  stockType: string;
  materialUoms?: Array<{
    id: string;
    unitId: string;
    unit: { id: string; name: string };
    isBase: boolean;
    parentUomId: string | null;
    factorToParent: number;
  }>;
}

export interface NonStockReconcileJob {
  id: string;
  jobNumber: string;
  description?: string | null;
  customerName?: string;
}

export interface NonStockReconcileHistoryItem {
  id: string;
  quantity: number;
  totalCost: number;
  averageCost: number;
  notes?: string | null;
  date: string | Date;
  createdAt?: string | Date;
  materialName: string;
  unit: string;
  jobId: string;
  jobNumber: string;
  jobDescription?: string;
  customerName?: string;
}

export interface NonStockReconcileData {
  materials: NonStockReconcileMaterial[];
  jobs: NonStockReconcileJob[];
  selectedMonth?: string;
  history: NonStockReconcileHistoryItem[];
}

export interface NonStockReconcilePayload {
  jobIds: string[];
  lines: Array<{
    materialId: string;
    quantity: number;
    quantityUomId?: string;
    warehouseId?: string;
  }>;
  allocations: Array<{
    jobId: string;
    materialId: string;
    quantity: number;
  }>;
  notes?: string;
  date?: string;
}

export interface ManualStockAdjustmentLinePayload {
  materialId: string;
  warehouseId: string;
  quantityDelta: number;
  unitCost?: number;
}

export interface ManualStockAdjustmentPayload {
  lines: ManualStockAdjustmentLinePayload[];
  reason: string;
  evidenceType: 'PHYSICAL_COUNT' | 'DAMAGE_REPORT' | 'SUPPLIER_CLAIM' | 'CUSTOMER_RETURN' | 'OTHER';
  evidenceReference: string;
  evidenceNotes?: string;
  notes?: string;
}

interface ManualStockAdjustmentPolicySummary {
  positiveLineCount: number;
  negativeLineCount: number;
  highEvidenceNegativeLineCount: number;
  largestNegativeQty: number;
  requiresEnhancedEvidence: boolean;
  requiresDecisionNote: boolean;
}

export const transactionsApi = appApi.injectEndpoints({
  endpoints: (builder) => ({
    getTransactionsByJob: builder.query<
      { items: Transaction[]; total: number },
      { jobId: string; jobIds?: string[]; limit?: number; offset?: number; since?: string; before?: string }
    >({
      query: ({ jobId, jobIds, limit = 100, offset = 0, since, before }) => {
        const params = new URLSearchParams({ withTotal: '1', offset: String(offset) });
        if (since) params.set('since', since);
        if (before) params.set('before', before);
        if (jobIds && jobIds.length > 0) {
          jobIds.forEach((id) => params.append('jobIds', id));
        } else {
          params.set('jobId', jobId);
        }
        params.set('limit', String(limit));
        return `/transactions?${params.toString()}`;
      },
      transformResponse: (r: { data: { items: Transaction[]; total: number } }) => r.data,
      providesTags: (result, error, arg) => [
        { type: 'Transaction', id: arg.jobId },
        { type: 'Transaction', id: 'LIST' },
      ],
    }),

    addTransaction: builder.mutation<Transaction, AddTransactionPayload>({
      query: (body) => ({
        url: '/transactions',
        method: 'POST',
        body,
      }),
      transformResponse: (r: { data: Transaction }) => r.data,
      invalidatesTags: (result, error, arg) => [
        { type: 'Transaction', id: arg.jobId || 'LIST' },
        { type: 'Transaction', id: 'LIST' },
        { type: 'JobMaterials', id: arg.jobId || 'LIST' },
        { type: 'Material', id: arg.materialId },
        { type: 'Material', id: 'LIST' },
        { type: 'StockBatch', id: 'LIST' },
        { type: 'StockValuation' },
        { type: 'DispatchEntry' },
        { type: 'Consumption' },
        { type: 'StockExceptionApproval' },
      ],
    }),

    addBatchTransaction: builder.mutation<
      {
        created: number;
        ids: string[];
        deliveryNoteNumber?: number | null;
        deliveryNoteId?: string | null;
      },
      BatchTransactionPayload
    >({
      query: (body) => ({
        url: '/transactions/batch',
        method: 'POST',
        body,
      }),
      transformResponse: (r: {
        data: {
          created: number;
          ids: string[];
          deliveryNoteNumber?: number | null;
          deliveryNoteId?: string | null;
        };
      }) => r.data,
      invalidatesTags: (result, error, arg) => {
        const materialIds = extractBatchMaterialIds(arg);
        return [
          { type: 'Material', id: 'LIST' },
          ...materialIds.map((id) => ({ type: 'Material' as const, id })),
          ...materialIds.map((id) => ({ type: 'PriceLog' as const, id })),
          { type: 'Transaction', id: 'LIST' },
          { type: 'ReceiptEntry' },
          { type: 'StockBatch', id: 'LIST' },
          { type: 'StockValuation' },
          { type: 'DispatchEntry' },
          { type: 'DispatchEntryRevision' },
          { type: 'JobMaterials' },
          { type: 'Consumption' },
          { type: 'StockExceptionApproval' },
          { type: 'LocalPurchaseOrder' },
        ];
      },
    }),

    deleteTransaction: builder.mutation<{ deleted: boolean }, string>({
      query: (id) => ({
        url: `/transactions/${id}`,
        method: 'DELETE',
      }),
      transformResponse: (r: { deleted: boolean }) => r,
      invalidatesTags: [
        { type: 'DispatchEntry' },
        { type: 'Transaction', id: 'LIST' },
        { type: 'Material', id: 'LIST' },
        { type: 'StockBatch', id: 'LIST' },
        { type: 'StockValuation' },
        { type: 'ReceiptEntry' },
        { type: 'Consumption' },
        { type: 'StockExceptionApproval' },
      ],
    }),

    transferStock: builder.mutation<TransferResult, TransferPayload>({
      query: (body) => ({
        url: '/transactions/transfer',
        method: 'POST',
        body,
      }),
      transformResponse: (r: { data: TransferResult }) => r.data,
      invalidatesTags: [
        { type: 'Material', id: 'LIST' },
        { type: 'StockBatch', id: 'LIST' },
        { type: 'Transaction', id: 'LIST' },
        { type: 'Transaction', id: 'TRANSFER_LEDGER' },
        { type: 'StockValuation' },
        { type: 'DispatchEntry' },
        { type: 'ReceiptEntry' },
        { type: 'Consumption' },
      ],
    }),

    getTransferLedger: builder.query<TransferLedgerItem[], void>({
      query: () => '/transactions/transfers',
      transformResponse: (r: { data: TransferLedgerItem[] }) => r.data,
      providesTags: [{ type: 'Transaction', id: 'TRANSFER_LEDGER' }],
    }),

    getTransferLedgerPage: builder.query<
      { items: TransferLedgerItem[]; total: number },
      { limit: number; offset: number; search?: string }
    >({
      query: ({ limit, offset, search }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(offset));
        if (search?.trim()) params.set('search', search.trim());
        return `/transactions/transfers?${params.toString()}`;
      },
      transformResponse: (r: { data: { items: TransferLedgerItem[]; total: number } }) => r.data,
      providesTags: [{ type: 'Transaction', id: 'TRANSFER_LEDGER' }],
    }),

    warehouseTransferStock: builder.mutation<
      WarehouseTransferResult,
      WarehouseTransferBatchPayload
    >({
      query: (body) => ({
        url: '/transactions/warehouse-transfer',
        method: 'POST',
        body,
      }),
      transformResponse: (r: { data: WarehouseTransferResult }) => r.data,
      invalidatesTags: [
        { type: 'Material', id: 'LIST' },
        { type: 'StockBatch', id: 'LIST' },
        { type: 'Transaction', id: 'LIST' },
        { type: 'Transaction', id: 'TRANSFER_LEDGER' },
        { type: 'Transaction', id: 'WAREHOUSE_TRANSFER_LEDGER' },
        { type: 'ReceiptEntry' },
        { type: 'StockValuation' },
      ],
    }),

    getWarehouseTransferLedger: builder.query<WarehouseTransferLedgerItem[], void>({
      query: () => '/transactions/warehouse-transfers',
      transformResponse: (r: { data: WarehouseTransferLedgerItem[] }) => r.data,
      providesTags: [{ type: 'Transaction', id: 'WAREHOUSE_TRANSFER_LEDGER' }],
    }),

    getWarehouseTransferLedgerPage: builder.query<
      { items: WarehouseTransferLedgerItem[]; total: number },
      WarehouseTransferPageQuery
    >({
      query: (arg) => `/transactions/warehouse-transfers?${warehouseTransferPageParams(arg)}`,
      transformResponse: (r: { data: { items: WarehouseTransferLedgerItem[]; total: number } }) => r.data,
      providesTags: [{ type: 'Transaction', id: 'WAREHOUSE_TRANSFER_LEDGER' }],
    }),

    getWarehouseTransfer: builder.query<WarehouseTransferDetail, string>({
      query: (id) => `/transactions/warehouse-transfers/${encodeURIComponent(id)}`,
      transformResponse: (r: { data: WarehouseTransferDetail }) => r.data,
      providesTags: (result, error, id) => [{ type: 'Transaction', id: `WAREHOUSE_TRANSFER:${id}` }],
    }),

    deleteWarehouseTransfer: builder.mutation<{ deleted: boolean; transferNumber: string }, string>({
      query: (id) => ({
        url: `/transactions/warehouse-transfers/${encodeURIComponent(id)}`,
        method: 'DELETE',
      }),
      transformResponse: (r: { data: { deleted: boolean; transferNumber: string } }) => r.data,
      invalidatesTags: (result) =>
        result
          ? [
              { type: 'Material', id: 'LIST' },
              { type: 'StockBatch', id: 'LIST' },
              { type: 'Transaction', id: 'LIST' },
              { type: 'Transaction', id: 'WAREHOUSE_TRANSFER_LEDGER' },
              { type: 'ReceiptEntry' },
              { type: 'StockValuation' },
            ]
          : [],
    }),

    getDispatchEntry: builder.query<DispatchEntryResponse, { jobId: string; date: string }>({
      query: ({ jobId, date }) =>
        `/transactions/dispatch-entry?jobId=${jobId}&date=${date}`,
      transformResponse: (r: { data: DispatchEntryResponse }) => r.data,
      providesTags: [{ type: 'DispatchEntry' }],
    }),

    getDispatchEntryRevisions: builder.query<
      { revisions: DispatchEntryRevisionRow[] },
      { jobId: string; date: string }
    >({
      query: ({ jobId, date }) =>
        `/transactions/dispatch-entry/revisions?jobId=${encodeURIComponent(jobId)}&date=${encodeURIComponent(date)}`,
      transformResponse: (r: { data: { revisions: DispatchEntryRevisionRow[] } }) => r.data,
      providesTags: (result, error, arg) => [
        { type: 'DispatchEntryRevision', id: `${arg.jobId}:${arg.date}` },
      ],
    }),

    getNonStockReconcileData: builder.query<NonStockReconcileData, { date?: string; omitHistory?: boolean } | void>({
      query: (arg) => {
        const params = new URLSearchParams();
        const date = arg && 'date' in arg ? arg.date : undefined;
        if (date) params.set('date', date);
        if (arg && 'omitHistory' in arg && arg.omitHistory) params.set('omitHistory', '1');
        const q = params.toString();
        return q ? `/transactions/non-stock-reconcile?${q}` : '/transactions/non-stock-reconcile';
      },
      transformResponse: (r: { data: NonStockReconcileData }) => r.data,
      providesTags: [{ type: 'Transaction', id: 'NON_STOCK_RECONCILE' }],
    }),

    getNonStockReconcileHistoryPage: builder.query<
      { history: NonStockReconcileHistoryItem[]; historyTotal: number },
      { limit: number; offset: number; search?: string; date?: string }
    >({
      query: ({ limit, offset, search, date }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(offset));
        if (search?.trim()) params.set('search', search.trim());
        if (date) params.set('date', date);
        return `/transactions/non-stock-reconcile?${params.toString()}`;
      },
      transformResponse: (r: {
        data: { history: NonStockReconcileHistoryItem[]; historyTotal?: number };
      }) => ({
        history: r.data.history ?? [],
        historyTotal: r.data.historyTotal ?? r.data.history?.length ?? 0,
      }),
      providesTags: [{ type: 'Transaction', id: 'NON_STOCK_RECONCILE_HISTORY' }],
    }),

    reconcileNonStock: builder.mutation<{ created: number; ids: string[] }, NonStockReconcilePayload>({
      query: (body) => ({
        url: '/transactions/non-stock-reconcile',
        method: 'POST',
        body,
      }),
      transformResponse: (r: { data: { created: number; ids: string[] } }) => r.data,
      invalidatesTags: [
        { type: 'Material', id: 'LIST' },
        { type: 'StockBatch', id: 'LIST' },
        { type: 'Transaction', id: 'LIST' },
        { type: 'Transaction', id: 'NON_STOCK_RECONCILE' },
        { type: 'Transaction', id: 'NON_STOCK_RECONCILE_HISTORY' },
        { type: 'JobMaterials' },
        { type: 'StockValuation' },
        { type: 'DispatchEntry' },
        { type: 'ReceiptEntry' },
        { type: 'Consumption' },
      ],
    }),

    requestManualStockAdjustment: builder.mutation<
      {
        requested: boolean;
        id: string;
        referenceId: string;
        referenceNumber: string;
        status: 'PENDING' | 'APPROVED';
        appliedTransactionIds: string[];
        lineCount: number;
        policySummary?: ManualStockAdjustmentPolicySummary;
      },
      ManualStockAdjustmentPayload
    >({
      query: (body) => ({
        url: '/transactions/manual-adjustment',
        method: 'POST',
        body,
      }),
      transformResponse: (r: {
        data: {
          requested: boolean;
          id: string;
          referenceId: string;
          referenceNumber: string;
          status: 'PENDING' | 'APPROVED';
          appliedTransactionIds: string[];
          lineCount: number;
          policySummary?: ManualStockAdjustmentPolicySummary;
        };
      }) => r.data,
      invalidatesTags: [
        { type: 'Material', id: 'LIST' },
        { type: 'Warehouse', id: 'LIST' },
        { type: 'StockBatch', id: 'LIST' },
        { type: 'Transaction', id: 'LIST' },
        { type: 'StockValuation' },
        { type: 'StockIntegrity' },
        { type: 'StockExceptionApproval' },
        { type: 'ReceiptEntry' },
      ],
    }),
  }),
});

export const {
  useGetTransactionsByJobQuery,
  useLazyGetTransactionsByJobQuery,
  useAddTransactionMutation,
  useAddBatchTransactionMutation,
  useDeleteTransactionMutation,
  useTransferStockMutation,
  useGetTransferLedgerQuery,
  useGetTransferLedgerPageQuery,
  useWarehouseTransferStockMutation,
  useGetWarehouseTransferLedgerQuery,
  useGetWarehouseTransferLedgerPageQuery,
  useGetWarehouseTransferQuery,
  useLazyGetWarehouseTransferQuery,
  useDeleteWarehouseTransferMutation,
  useGetDispatchEntryQuery,
  useGetDispatchEntryRevisionsQuery,
  useGetNonStockReconcileDataQuery,
  useGetNonStockReconcileHistoryPageQuery,
  useReconcileNonStockMutation,
  useRequestManualStockAdjustmentMutation,
} = transactionsApi;
