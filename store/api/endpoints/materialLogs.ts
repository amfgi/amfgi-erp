import { appApi } from '../appApi';

export interface MaterialLog {
  id: string;
  materialId: string;
  action: 'created' | 'updated';
  changes: Record<string, any>;
  changedBy: string;
  timestamp: Date;
}

export interface PriceLog {
  id: string;
  materialId: string;
  previousPrice: number;
  currentPrice: number;
  source: 'manual' | 'bill';
  changedBy: string;
  billId?: string;
  notes?: string;
  timestamp: Date;
  enteredPrice?: number | string | null;
  enteredUnit?: string | null;
}

export interface SupplierLogSupply {
  receiptNumber: string;
  warehouseName: string | null;
  receivedDate: string;
  quantity: number;
  price: number;
  totalCost: number;
  unit: string | null;
}

export interface SupplierLogSupplier {
  supplierId: string | null;
  supplierName: string;
  lastSuppliedAt: string;
  lastPrice: number;
  lastQuantity: number;
  lastUnit: string | null;
  supplies: SupplierLogSupply[];
}

export interface MaterialSupplierLog {
  suppliers: SupplierLogSupplier[];
}

export const materialLogsApi = appApi.injectEndpoints({
  endpoints: (builder) => ({
    getMaterialLogs: builder.query<MaterialLog[], string>({
      query: (materialId) => `/materials/${materialId}/logs`,
      transformResponse: (r: any) => (Array.isArray(r) ? r : r.data || []),
      providesTags: (result, error, materialId) =>
        result
          ? [{ type: 'MaterialLog', id: materialId }]
          : [{ type: 'MaterialLog', id: materialId }],
    }),

    getPriceLogs: builder.query<PriceLog[], string>({
      query: (materialId) => `/materials/${materialId}/price-logs`,
      transformResponse: (r: any) => (Array.isArray(r) ? r : r.data || []),
      providesTags: (result, error, materialId) =>
        result
          ? [{ type: 'PriceLog', id: materialId }]
          : [{ type: 'PriceLog', id: materialId }],
    }),

    getMaterialSupplierLog: builder.query<MaterialSupplierLog, string>({
      query: (materialId) => `/materials/${encodeURIComponent(materialId)}/supplier-log`,
      transformResponse: (r: { data?: { suppliers?: SupplierLogSupplier[] } }) => ({
        suppliers: r.data?.suppliers ?? [],
      }),
    }),

    /** The same log with every receipt of each supplier, not only the latest few. */
    getMaterialSupplyHistory: builder.query<MaterialSupplierLog, string>({
      query: (materialId) => `/materials/${encodeURIComponent(materialId)}/supplier-log?history=all`,
      transformResponse: (r: { data?: { suppliers?: SupplierLogSupplier[] } }) => ({
        suppliers: r.data?.suppliers ?? [],
      }),
    }),

    createMaterialLog: builder.mutation<MaterialLog, any>({
      query: (body) => ({
        url: '/materials/logs',
        method: 'POST',
        body,
      }),
      transformResponse: (r: any) => (r && '_id' in r ? r : r.data || r),
      invalidatesTags: (result, error, arg) => [{ type: 'MaterialLog', id: arg.materialId }],
    }),

    createPriceLog: builder.mutation<any, any>({
      query: (body) => ({
        url: '/materials/price-logs',
        method: 'POST',
        body,
      }),
      transformResponse: (r: any) => (r && '_id' in r ? r : r.data || r),
      invalidatesTags: (result, error, arg) => [{ type: 'PriceLog', id: arg.materialId }],
    }),
  }),
  overrideExisting: true,
});

export const {
  useGetMaterialLogsQuery,
  useGetPriceLogsQuery,
  useGetMaterialSupplierLogQuery,
  useGetMaterialSupplyHistoryQuery,
  useCreateMaterialLogMutation,
  useCreatePriceLogMutation,
} = materialLogsApi;
