import type {
  MaterialColumnChange,
  MaterialColumnClassification,
} from '@/lib/import-export/materialColumnUpdate';
import { LIST_PAGE_SIZE_OPTIONS } from '@/lib/pagination/serverList';
import type { MaterialBatchStock } from '@/lib/stock/materialBatchStock';
import { appApi } from '../appApi';

export const MATERIAL_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS;

export type MaterialsListParams = {
  limit: number;
  offset: number;
  search?: string;
  /** 'product' looks in IDs, item name, external item name and description, best field first. */
  searchBy?: 'product';
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  stock?: 'low';
};

export type MaterialsListResponse = {
  items: Material[];
  total: number;
};

export interface MaterialUomDto {
  id: string;
  unitId: string;
  unitName: string;
  isBase: boolean;
  parentUomId: string | null;
  factorToParent: number;
  factorToBase: number;
}

export interface MaterialWarehouseStockDto {
  warehouseId: string;
  currentStock: number;
  /** Only on a single material. */
  warehouseName?: string;
}

export interface Material {
  id: string;
  companyId: string;
  name: string;
  description?: string;
  imageUrl?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentMimeType?: string;
  photoGallery?: Array<{ url: string; fileName: string; mimeType: string }>;
  documentFiles?: Array<{ url: string; fileName: string; mimeType: string }>;
  unit: string;
  category?: string;
  categoryId?: string | null;
  warehouse?: string;
  warehouseId?: string | null;
  stockType: string;
  allowNegativeConsumption: boolean;
  externalItemName?: string;
  ids?: string | null;
  currentStock: number;
  reorderLevel?: number | null;
  unitCost?: number;
  /** Per selling unit. */
  salePrice?: number | null;
  /** Per selling unit. Proformas and invoices cannot go below it. Empty means no limit. */
  minSalePrice?: number | null;
  netWeight?: number | null;
  grossWeight?: number | null;
  dimension?: string | null;
  assemblyOutputQuantity?: number;
  assemblyOverheadPercent?: number;
  assemblyUseDynamicCost?: boolean;
  isActive: boolean;
  incomeAccountId?: string | null;
  cogsAccountId?: string | null;
  inventoryAccountId?: string | null;
  /** The packing unit it is bought or sold in. Null is the base unit. */
  buyingUomId?: string | null;
  sellingUomId?: string | null;
  incomeAccountName?: string | null;
  cogsAccountName?: string | null;
  inventoryAccountName?: string | null;
  incomeAccountProblem?: string | null;
  cogsAccountProblem?: string | null;
  inventoryAccountProblem?: string | null;
  /** What the stock on hand is worth. Only on a single material. */
  stockValue?: number;
  /** The batches that still hold stock. Only on a single material. */
  batchStock?: MaterialBatchStock;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  materialUoms?: MaterialUomDto[];
  materialWarehouseStocks?: MaterialWarehouseStockDto[];
}

export interface MaterialAssemblyRow {
  id?: string;
  componentMaterialId: string;
  quantity: number;
  componentMaterial?: {
    id: string;
    name: string;
    unit: string;
    unitCost: number;
    isActive: boolean;
  };
  lineCost?: number;
}

export interface MaterialAssembly {
  outputQuantity: number;
  overheadPercent: number;
  components: MaterialAssemblyRow[];
}

export interface LowStockItem {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  reorderLevel: number;
}

export interface StockDashboardStats {
  activeMaterials: number;
  lowStockCount: number;
  lowStockItems: LowStockItem[];
  openBatches: number;
  totalBatches: number;
}

export interface MaterialLedgerChoice {
  id: string;
  label: string;
  systemKey: string | null;
}

type ClearableMaterialField = 'description' | 'category' | 'warehouse' | 'externalItemName' | 'imageUrl';

/** null clears the field; leaving it out keeps what is saved. */
export type MaterialUpdateInput = Partial<Omit<Material, ClearableMaterialField>> & {
  [Field in ClearableMaterialField]?: string | null;
} & {
  /** The unit, by its id in Settings > Units, of the packing it is bought or sold in. Null is the base unit. */
  buyingUnitId?: string | null;
  sellingUnitId?: string | null;
};

export type MaterialCreateInput = Partial<Material> & {
  buyingUnitId?: string;
  sellingUnitId?: string;
  packingUnits?: Array<{ unitId: string; parentUnitId?: string; factorToParent: number }>;
};

interface CrossCompanyMaterial {
  id: string;
  name: string;
  unit: string;
  warehouse?: string;
  warehouseId?: string | null;
  allowNegativeConsumption?: boolean;
  currentStock: number;
  isActive: boolean;
  materialUoms?: MaterialUomDto[];
}

function normalizeMaterial(material: Material): Material {
  return {
    ...material,
    category: material.category ?? undefined,
    warehouse: material.warehouse ?? undefined,
    externalItemName: material.externalItemName ?? undefined,
  };
}

function normalizeCrossCompanyMaterial(material: CrossCompanyMaterial): CrossCompanyMaterial {
  return {
    ...material,
    warehouse: material.warehouse ?? undefined,
  };
}

export const materialsApi = appApi.injectEndpoints({
  endpoints: (builder) => ({
    getMaterials: builder.query<Material[], void>({
      query: () => '/materials',
      transformResponse: (r: { data: Material[] }) => r.data.map(normalizeMaterial),
      providesTags: (result) =>
        result
          ? [{ type: 'Material', id: 'LIST' }, ...result.map((m) => ({ type: 'Material' as const, id: m.id }))]
          : [{ type: 'Material', id: 'LIST' }],
    }),

    getMaterialsPage: builder.query<MaterialsListResponse, MaterialsListParams>({
      query: ({ limit, offset, search, searchBy, sortBy, sortDir, stock }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(offset));
        if (search?.trim()) params.set('search', search.trim());
        if (searchBy) params.set('searchBy', searchBy);
        if (sortBy?.trim()) params.set('sortBy', sortBy.trim());
        if (sortDir) params.set('sortDir', sortDir);
        if (stock === 'low') params.set('stock', 'low');
        return `/materials?${params.toString()}`;
      },
      transformResponse: (r: { data: MaterialsListResponse }) => ({
        items: r.data.items.map(normalizeMaterial),
        total: r.data.total,
      }),
      providesTags: (result) =>
        result
          ? [
              { type: 'Material', id: 'LIST' },
              ...result.items.map((m) => ({ type: 'Material' as const, id: m.id })),
            ]
          : [{ type: 'Material', id: 'LIST' }],
    }),

    getMaterialsForExport: builder.query<Material[], { stock?: 'low' } | void>({
      query: (params) => {
        if (params?.stock === 'low') return '/materials?stock=low';
        return '/materials';
      },
      transformResponse: (r: { data: Material[] }) => r.data.map(normalizeMaterial),
    }),

    getStockDashboardStats: builder.query<StockDashboardStats, void>({
      query: () => '/stock/dashboard-stats',
      transformResponse: (r: { data: StockDashboardStats }) => r.data,
      providesTags: ['Material', 'StockBatch'],
    }),

    getMaterialById: builder.query<Material, string>({
      query: (id) => `/materials/${id}`,
      transformResponse: (r: { data: Material }) => normalizeMaterial(r.data),
      providesTags: (result, error, id) => [{ type: 'Material', id }],
    }),

    getMaterialLedgerChoices: builder.query<{ income: MaterialLedgerChoice[]; cost: MaterialLedgerChoice[]; inventory: MaterialLedgerChoice[] }, void>({
      query: () => '/materials/ledger-accounts',
      transformResponse: (r: { data: { income: MaterialLedgerChoice[]; cost: MaterialLedgerChoice[]; inventory: MaterialLedgerChoice[] } }) => r.data,
    }),

    createMaterial: builder.mutation<Material, MaterialCreateInput>({
      query: (body) => ({
        url: '/materials',
        method: 'POST',
        body,
      }),
      transformResponse: (r: { data: Material }) => normalizeMaterial(r.data),
      invalidatesTags: [{ type: 'Material', id: 'LIST' }],
    }),

    updateMaterial: builder.mutation<Material, { id: string; data: MaterialUpdateInput }>({
      query: ({ id, data }) => ({
        url: `/materials/${id}`,
        method: 'PUT',
        body: data,
      }),
      transformResponse: (r: { data: Material }) => normalizeMaterial(r.data),
      invalidatesTags: (result, error, { id }) => [
        { type: 'Material', id },
        { type: 'Material', id: 'LIST' },
        { type: 'PriceLog', id },
      ],
    }),

    deleteMaterialFile: builder.mutation<{ deleted: boolean }, { materialId: string; url: string }>({
      query: (body) => ({
        url: '/upload/material-asset',
        method: 'DELETE',
        body,
      }),
      transformResponse: (r: { data: { deleted: boolean } }) => r.data,
      invalidatesTags: (result, error, { materialId }) => [
        { type: 'Material', id: materialId },
        { type: 'Material', id: 'LIST' },
      ],
    }),

    deleteMaterial: builder.mutation<{ deleted: boolean; deactivated?: boolean }, string>({
      query: (id) => ({
        url: `/materials/${id}`,
        method: 'DELETE',
      }),
      transformResponse: (r: { data?: { deleted: boolean; deactivated?: boolean }; deleted?: boolean }) =>
        r.data ?? { deleted: r.deleted ?? false },
      invalidatesTags: (result, error, id) => [
        { type: 'Material', id },
        { type: 'Material', id: 'LIST' },
        { type: 'StockValuation' },
      ],
    }),

    deactivateMaterial: builder.mutation<{ deactivated: boolean }, string>({
      query: (id) => ({
        url: `/materials/${id}`,
        method: 'DELETE',
        body: { deactivate: true },
      }),
      transformResponse: (r: { data?: { deactivated?: boolean; deleted?: boolean } }) => ({
        deactivated: r.data?.deactivated ?? !r.data?.deleted,
      }),
      invalidatesTags: (result, error, id) => [
        { type: 'Material', id },
        { type: 'Material', id: 'LIST' },
        { type: 'StockValuation' },
      ],
    }),

    getCrossCompanyMaterials: builder.query<CrossCompanyMaterial[], string>({
      query: (companyId) => `/materials/cross-company?companyId=${companyId}`,
      transformResponse: (r: { data: CrossCompanyMaterial[] }) => r.data.map(normalizeCrossCompanyMaterial),
    }),

    bulkCreateMaterials: builder.mutation<
      { created: number; updated: number; skipped: number; warnings: string[] },
      { newRows: unknown[]; updateRows: unknown[] }
    >({
      query: (body) => ({
        url: '/materials/bulk',
        method: 'POST',
        body,
      }),
      transformResponse: (r: {
        data: { created: number; updated: number; skipped: number; warnings: string[] };
      }) => r.data,
      invalidatesTags: [{ type: 'Material', id: 'LIST' }],
    }),

    previewMaterialColumnUpdate: builder.mutation<
      MaterialColumnClassification & {
        summary: { new: number; update: number; unchanged: number; skipped: number };
      },
      { rows: (string | number | boolean | null)[][] }
    >({
      query: ({ rows }) => ({
        url: '/materials/column-update',
        method: 'POST',
        body: { mode: 'preview', rows },
      }),
      transformResponse: (r: {
        data: MaterialColumnClassification & {
          summary: { new: number; update: number; unchanged: number; skipped: number };
        };
      }) => r.data,
    }),

    applyMaterialColumnUpdate: builder.mutation<
      {
        updated: number;
        skipped: number;
        results: Array<{
          rowNumber: number;
          materialId: string;
          status: 'updated' | 'skipped';
          reason: string | null;
          appliedFields: string[];
        }>;
      },
      {
        rows: Array<{
          rowNumber: number;
          materialId: string;
          itemName: string;
          changes: MaterialColumnChange[];
        }>;
      }
    >({
      query: ({ rows }) => ({
        url: '/materials/column-update',
        method: 'POST',
        body: { mode: 'apply', rows },
      }),
      transformResponse: (r: {
        data: {
          updated: number;
          skipped: number;
          results: Array<{
            rowNumber: number;
            materialId: string;
            status: 'updated' | 'skipped';
            reason: string | null;
            appliedFields: string[];
          }>;
        };
      }) => r.data,
      invalidatesTags: [{ type: 'Material', id: 'LIST' }, 'StockValuation'],
    }),

    createMaterialUom: builder.mutation<
      MaterialUomDto,
      { materialId: string; body: Record<string, unknown> }
    >({
      query: ({ materialId, body }) => ({
        url: `/materials/${materialId}/uoms`,
        method: 'POST',
        body,
      }),
      transformResponse: (r: { data: MaterialUomDto }) => r.data,
      invalidatesTags: (r, e, { materialId }) => [
        { type: 'Material', id: materialId },
        { type: 'Material', id: 'LIST' },
      ],
    }),

    deleteMaterialUom: builder.mutation<{ deleted: boolean }, { materialId: string; uomId: string }>({
      query: ({ materialId, uomId }) => ({
        url: `/materials/${materialId}/uoms/${uomId}`,
        method: 'DELETE',
      }),
      transformResponse: (r: { data: { deleted: boolean } }) => r.data,
      invalidatesTags: (r, e, { materialId }) => [
        { type: 'Material', id: materialId },
        { type: 'Material', id: 'LIST' },
      ],
    }),

    getMaterialAssembly: builder.query<MaterialAssembly, string>({
      query: (materialId) => `/materials/${materialId}/assembly`,
      transformResponse: (r: { data: MaterialAssembly }) => r.data,
      providesTags: (result, error, materialId) => [{ type: 'Material', id: materialId }],
    }),

    upsertMaterialAssembly: builder.mutation<
      { saved: boolean },
      {
        materialId: string;
        outputQuantity: number;
        overheadPercent: number;
        components: { componentMaterialId: string; quantity: number }[];
      }
    >({
      query: ({ materialId, ...body }) => ({
        url: `/materials/${materialId}/assembly`,
        method: 'PUT',
        body,
      }),
      transformResponse: (r: { data: { saved: boolean } }) => r.data,
      invalidatesTags: (result, error, { materialId }) => [
        { type: 'Material', id: materialId },
        { type: 'Material', id: 'LIST' },
        { type: 'PriceLog', id: materialId },
      ],
    }),

    getMaterialTransactionReport: builder.query<
      {
        material: {
          id: string;
          name: string;
          unit: string;
          externalItemName: string | null;
        };
        dateRangeLabel: string;
        from: string | null;
        to: string | null;
        stockDifference: number;
        rows: Array<{
          id: string;
          kind: string;
          date: string;
          sortDate: string;
          kindLabel: string;
          jobNumber: string | null;
          partyName: string | null;
          quantity: number;
          unit: string;
          value: number;
          href: string | null;
          notePreview: string | null;
          direction: 'in' | 'out' | 'moved' | null;
          detail: string | null;
          enteredAt?: string;
          stockAfter: number | null;
        }>;
      },
      { materialId: string; from?: string; to?: string }
    >({
      query: ({ materialId, from, to }) => {
        const params = new URLSearchParams();
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        const query = params.toString();
        return `/materials/${materialId}/transaction-report${query ? `?${query}` : ''}`;
      },
      transformResponse: (r: {
        data: {
          material: {
            id: string;
            name: string;
            unit: string;
            externalItemName: string | null;
          };
          dateRangeLabel: string;
          from: string | null;
          to: string | null;
          stockDifference: number;
          rows: Array<{
            id: string;
            kind: string;
            date: string;
            sortDate: string;
            kindLabel: string;
            jobNumber: string | null;
            partyName: string | null;
            quantity: number;
            unit: string;
            value: number;
            href: string | null;
            notePreview: string | null;
            direction: 'in' | 'out' | 'moved' | null;
            detail: string | null;
            enteredAt?: string;
            stockAfter: number | null;
          }>;
        };
      }) => r.data,
      providesTags: (_result, _error, { materialId }) => [{ type: 'Material', id: materialId }, 'Transaction'],
    }),
  }),
});

export const {
  useGetMaterialsQuery,
  useGetMaterialsPageQuery,
  useLazyGetMaterialsPageQuery,
  useLazyGetMaterialsForExportQuery,
  useGetMaterialsForExportQuery,
  useGetStockDashboardStatsQuery,
  useGetMaterialByIdQuery,
  useGetMaterialLedgerChoicesQuery,
  useLazyGetMaterialByIdQuery,
  useCreateMaterialMutation,
  useUpdateMaterialMutation,
  useDeleteMaterialFileMutation,
  useDeleteMaterialMutation,
  useDeactivateMaterialMutation,
  useGetCrossCompanyMaterialsQuery,
  useBulkCreateMaterialsMutation,
  usePreviewMaterialColumnUpdateMutation,
  useApplyMaterialColumnUpdateMutation,
  useCreateMaterialUomMutation,
  useDeleteMaterialUomMutation,
  useGetMaterialAssemblyQuery,
  useLazyGetMaterialAssemblyQuery,
  useUpsertMaterialAssemblyMutation,
  useGetMaterialTransactionReportQuery,
  useLazyGetMaterialTransactionReportQuery,
} = materialsApi;
