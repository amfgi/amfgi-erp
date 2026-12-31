import type { LpoDocument } from '@/lib/stock/lpoDocument';
import type { LpoSupplierOption, MaterialOrderStatus } from '@/lib/stock/lpoOrderList';
import { appApi } from '../appApi';

export type LocalPurchaseOrderLine = {
  id: string;
  lineNo: number;
  materialId: string;
  materialName: string;
  unit: string;
  quantity: number;
  quantityUomId: string | null;
  /** In the default currency. */
  unitCost: number;
  /** The rate on the sheet, when the LPO is in another currency. */
  currencyUnitCost?: number;
  /** In the default currency, when the LPO is in another one. The lines add up to the subtotal. */
  lineTotal?: number;
  warehouseId: string;
  warehouseName: string;
  orderedQty: number;
  receivedQty: number;
  billedQty: number;
  openQty: number;
};

export type LocalPurchaseOrderStatus = 'draft' | 'processed' | 'unprocessed';

export type LocalPurchaseOrderStatusFilter = LocalPurchaseOrderStatus | 'all';

export type LocalPurchaseOrderListArgs = {
  search?: string;
  status?: LocalPurchaseOrderStatusFilter;
};

export type LocalPurchaseOrderDetail = {
  id: string;
  /** Empty on a draft. */
  lpoNumber: string;
  /** Not submitted yet. Its lines are read from the sheet and it cannot be received. */
  isDraft: boolean;
  supplierId: string;
  supplierName: string;
  orderDate: string;
  expectedDate: string | null;
  notes: string | null;
  supplier?: {
    id: string;
    name: string;
    address: string | null;
    city: string | null;
    country: string | null;
    contactPerson: string | null;
    phone: string | null;
    email: string | null;
    trnNumber: string | null;
  };
  /** The A4 sheet. Null on LPOs made before the sheet editor. */
  document?: LpoDocument | null;
  includeTax: boolean;
  taxAmount: number | null;
  subtotal: number;
  total: number;
  lineCount: number;
  filled: boolean;
  status: LocalPurchaseOrderStatus;
  partReceived: boolean;
  /** Until every line is received. */
  editable: boolean;
  /** A goods receipt uses it: the supplier and LPO number stay, and it cannot be deleted. */
  hasReceipt: boolean;
  company: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    letterheadUrl: string | null;
    trn: string | null;
  };
  lines: LocalPurchaseOrderLine[];
};

export type LocalPurchaseOrderWrite = {
  lpoNumber?: string;
  supplierId: string;
  orderDate: string;
  expectedDate?: string;
  notes?: string;
  includeTax?: boolean;
  taxAmount?: number | null;
  lines: Array<{
    materialId: string;
    quantity: number;
    quantityUomId?: string;
    unitCost: number;
    warehouseId: string;
  }>;
  /** The A4 sheet. When sent, the server takes the lines, dates and VAT from it. */
  document?: LpoDocument;
  /** Turns a draft into a real LPO. */
  submit?: boolean;
};

export type LpoDraftGroup = {
  supplierId: string;
  /** Adds to this draft instead of making a new one. */
  draftId?: string;
  items: Array<{ materialId: string; quantityUomId?: string; quantity?: number; unitPrice?: number }>;
};

const listTag = { type: 'LocalPurchaseOrder' as const, id: 'LIST' };

export const localPurchaseOrdersApi = appApi.injectEndpoints({
  endpoints: (builder) => ({
    getOpenLocalPurchaseOrders: builder.query<LocalPurchaseOrderDetail[], LocalPurchaseOrderListArgs | void>({
      query: (args) => {
        const params = new URLSearchParams();
        if (args?.search?.trim()) params.set('search', args.search.trim());
        if (args?.status && args.status !== 'unprocessed') params.set('status', args.status);
        const query = params.toString();
        return `/stock/local-purchase-orders${query ? `?${query}` : ''}`;
      },
      transformResponse: (response: { data: { items: LocalPurchaseOrderDetail[] } }) => response.data.items,
      providesTags: [listTag],
    }),
    getNextLocalPurchaseOrderNumber: builder.query<{
      lpoNumber: string;
      company: LocalPurchaseOrderDetail['company'];
    }, void>({
      query: () => '/stock/local-purchase-orders/next-number',
      transformResponse: (response: { data: { lpoNumber: string; company: LocalPurchaseOrderDetail['company'] } }) => response.data,
    }),
    getLocalPurchaseOrder: builder.query<LocalPurchaseOrderDetail, { id: string; excludeReceipt?: string }>({
      query: ({ id, excludeReceipt }) => {
        const params = new URLSearchParams();
        if (excludeReceipt) params.set('excludeReceipt', excludeReceipt);
        const query = params.toString();
        return `/stock/local-purchase-orders/${encodeURIComponent(id)}${query ? `?${query}` : ''}`;
      },
      transformResponse: (response: { data: LocalPurchaseOrderDetail }) => response.data,
      providesTags: (result, error, arg) => [{ type: 'LocalPurchaseOrder', id: arg.id }, listTag],
    }),
    getMaterialOrderStatus: builder.query<MaterialOrderStatus, void>({
      query: () => '/stock/local-purchase-orders/order-status',
      transformResponse: (response: { data: MaterialOrderStatus }) => response.data,
      providesTags: [listTag],
    }),
    getLpoSupplierOptions: builder.query<Record<string, LpoSupplierOption[]>, string[]>({
      query: (ids) => `/stock/local-purchase-orders/supplier-options?ids=${ids.map(encodeURIComponent).join(',')}`,
      transformResponse: (response: { data: { options: Record<string, LpoSupplierOption[]> } }) => response.data.options,
      providesTags: [listTag],
    }),
    createLpoDrafts: builder.mutation<{ ids: string[]; created: number; updated: number }, LpoDraftGroup[]>({
      query: (groups) => ({ url: '/stock/local-purchase-orders/drafts', method: 'POST', body: { groups } }),
      transformResponse: (response: { data: { ids: string[]; created: number; updated: number } }) => response.data,
      invalidatesTags: (result) => [listTag, ...(result?.ids ?? []).map((id) => ({ type: 'LocalPurchaseOrder' as const, id }))],
    }),
    createLocalPurchaseOrder: builder.mutation<LocalPurchaseOrderDetail, LocalPurchaseOrderWrite>({
      query: (body) => ({ url: '/stock/local-purchase-orders', method: 'POST', body }),
      transformResponse: (response: { data: LocalPurchaseOrderDetail }) => response.data,
      invalidatesTags: [listTag],
    }),
    updateLocalPurchaseOrder: builder.mutation<LocalPurchaseOrderDetail, { id: string; body: LocalPurchaseOrderWrite }>({
      query: ({ id, body }) => ({
        url: `/stock/local-purchase-orders/${encodeURIComponent(id)}`,
        method: 'PATCH',
        body,
      }),
      transformResponse: (response: { data: LocalPurchaseOrderDetail }) => response.data,
      invalidatesTags: (result, error, arg) => [{ type: 'LocalPurchaseOrder', id: arg.id }, listTag],
    }),
    deleteLocalPurchaseOrder: builder.mutation<{ deleted: boolean }, string>({
      query: (id) => ({
        url: `/stock/local-purchase-orders/${encodeURIComponent(id)}`,
        method: 'DELETE',
      }),
      transformResponse: (response: { data: { deleted: boolean } }) => response.data,
      invalidatesTags: [listTag],
    }),
  }),
});

export const {
  useGetOpenLocalPurchaseOrdersQuery,
  useGetNextLocalPurchaseOrderNumberQuery,
  useGetLocalPurchaseOrderQuery,
  useGetMaterialOrderStatusQuery,
  useGetLpoSupplierOptionsQuery,
  useCreateLpoDraftsMutation,
  useCreateLocalPurchaseOrderMutation,
  useUpdateLocalPurchaseOrderMutation,
  useDeleteLocalPurchaseOrderMutation,
} = localPurchaseOrdersApi;
