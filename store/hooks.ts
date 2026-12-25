import { useDispatch, useSelector } from 'react-redux';
import type { RootState, AppDispatch } from './store';

export const useAppDispatch = () => useDispatch<AppDispatch>();
export const useAppSelector = <T>(selector: (state: RootState) => T): T =>
  useSelector(selector);

// ============================================================================
// RTK Query Hooks — re-exported here for convenience
// Organized by domain: appApi (company-scoped) and adminApi (cross-company)
// ============================================================================

// Admin API hooks (cross-company)
export {
  useGetCompaniesQuery,
  useCreateCompanyMutation,
  useUpdateCompanyMutation,
  useDeleteCompanyMutation,
  type Company,
} from './api/adminEndpoints/companies';

export {
  useGetUsersQuery,
  useGetUsersPageQuery,
  useCreateUserMutation,
  useUpdateUserMutation,
  useDeleteUserMutation,
  USER_PAGE_SIZE_OPTIONS,
  type UsersListParams,
  type User,
} from './api/adminEndpoints/users';

export {
  useGetRolesQuery,
  useCreateRoleMutation,
  useUpdateRoleMutation,
  useDeleteRoleMutation,
} from './api/adminEndpoints/roles';

export {
  useGetCompanyProfilesQuery,
  useCreateCompanyProfileMutation,
  type CompanyProfile,
} from './api/adminEndpoints/profiles';

// App API hooks (company-scoped)
export {
  useGetMaterialsQuery,
  useGetMaterialsPageQuery,
  useLazyGetMaterialsPageQuery,
  useLazyGetMaterialsForExportQuery,
  useGetMaterialsForExportQuery,
  useGetStockDashboardStatsQuery,
  MATERIAL_PAGE_SIZE_OPTIONS,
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
  type Material,
  type MaterialUpdateInput,
  type MaterialUomDto,
  type MaterialAssembly,
  type MaterialAssemblyRow,
  type StockDashboardStats,
} from './api/endpoints/materials';

export {
  useGetStockBatchesQuery,
  useGetStockBatchesPageQuery,
  STOCK_BATCH_PAGE_SIZE_OPTIONS,
  type StockBatch,
} from './api/endpoints/stockBatches';

export {
  useGetFactoryProductionsQuery,
  usePostFactoryProductionMutation,
  type FactoryProductionEntry,
} from './api/endpoints/factoryProduction';

export {
  useGetJobsQuery,
  useGetJobsPageQuery,
  useLazyGetJobsForExportQuery,
  JOB_PAGE_SIZE_OPTIONS,
  useGetJobByIdQuery,
  useGetJobQuotationDocumentsQuery,
  useGetJobMaterialsQuery,
  useGetJobItemsQuery,
  useAddJobItemMutation,
  useAddJobTrackingItemMutation,
  useUpdateJobItemMutation,
  useDeleteJobItemMutation,
  useGetJobItemProgressEntriesQuery,
  useGetJobProgressEntriesForJobQuery,
  useAddJobItemProgressEntryMutation,
  useUpdateJobItemProgressEntryMutation,
  useDeleteJobItemProgressEntryMutation,
  useGetDailyQuantityLogQuery,
  useGetDailyQuantityLogPendingQuery,
  useGetDailyQuantityLogPendingPageQuery,
  useFinalizeQuantityLogDayMutation,
  useUnlockQuantityLogDayMutation,
  useAddQuantityLogAdhocJobMutation,
  useRemoveQuantityLogAdhocJobMutation,
  useGetFormulaLibrariesQuery,
  useGetFormulaLibraryByIdQuery,
  useCreateFormulaLibraryMutation,
  useUpdateFormulaLibraryMutation,
  useDeleteFormulaLibraryMutation,
  useGetFormulaLibraryVersionsQuery,
  useRestoreFormulaLibraryVersionMutation,
  useCalculateJobCostEngineMutation,
  useGetJobCostingSnapshotsQuery,
  useGetJobCostingSnapshotByIdQuery,
  useCreateJobCostingSnapshotMutation,
  useApproveJobCostingSnapshotMutation,
  useRenameJobCostingSnapshotMutation,
  useDeleteJobCostingSnapshotMutation,
  useGetDispatchBudgetWarningMutation,
  useCreateJobMutation,
  useUpdateJobMutation,
  useCheckJobSerialQuery,
  useChangeJobSerialMutation,
  usePromoteProvisionalJobMutation,
  useDeleteJobMutation,
  useBulkImportParentJobsMutation,
  useBulkImportJobVariationsMutation,
  type DispatchBudgetWarningResult,
  type DispatchBudgetWarningRow,
  type JobItemProgressEntry,
  type JobProgressEntryListRow,
  type DailyQuantityLogResponse,
  type DailyQuantityLogAssignment,
  type DailyQuantityLogTeam,
  type DailyQuantityLogItem,
  type DailyQuantityLogTracker,
  type DailyQuantityLogExistingEntry,
  type DailyQuantityLogJob,
  type DailyQuantityLogEligibleJob,
} from './api/endpoints/jobs';

export {
  useGetReceivableLedgersQuery,
  useGetCustomersQuery,
  useGetCustomerByIdQuery,
  useGetCustomersPageQuery,
  useLazyGetCustomersForExportQuery,
  useGetCustomersForExportQuery,
  useCreateCustomerMutation,
  useUpdateCustomerMutation,
  useDeleteCustomerMutation,
  useSyncCustomersFromPartyApiMutation,
  useBulkImportCustomersMutation,
  CUSTOMER_PAGE_SIZE_OPTIONS,
  type Customer,
  type CustomerReceivableLink,
  type ReceivableLedgerOption,
  type ReceivableLedgerBody,
  type CustomerWrite,
  type CustomersListParams,
  type CustomersListResponse,
  type CustomerStatusFilter,
  type CustomerFilter,
  type PartyRecordSource,
} from './api/endpoints/customers';

export {
  useGetSalesQueriesQuery,
  useGetSalesQueryQuery,
  useGetSalesRevisionsQuery,
  useGetSalesmenQuery,
  useCreateSalesQueryMutation,
  useDeleteSalesQueryMutation,
  useUpdateSalesQueryMutation,
  useForwardSalesToQuotationMutation,
  useGetSalesWorkLogQuery,
  useGetQuotationDocumentsQuery,
  useCreateQuotationDocumentTypeMutation,
  useRemoveQuotationDocumentTypeMutation,
  useAddQuotationDocumentMutation,
  useUpdateQuotationDocumentNoteMutation,
  useRemoveQuotationDocumentMutation,
  useReviseSalesQuotationMutation,
  useCheckQuotationSerialQuery,
  useChangeQuotationSerialMutation,
  useReceivePurchaseOrderMutation,
  useSetSalesClosureMutation,
  useCreateJobFromSalesMutation,
  useGetQuotationTermsTemplatesQuery,
  useCreateQuotationTermsTemplateMutation,
  useUpdateQuotationTermsTemplateMutation,
  useDeleteQuotationTermsTemplateMutation,
  useGetQuotationCustomSectionsQuery,
  useCreateQuotationCustomSectionMutation,
  useUpdateQuotationCustomSectionMutation,
  useDeleteQuotationCustomSectionMutation,
  useCreateQuotationCustomSectionVersionMutation,
  useUpdateQuotationCustomSectionVersionMutation,
  useDeleteQuotationCustomSectionVersionMutation,
  useGetQuotationSectionPresetsQuery,
  useCreateQuotationSectionPresetMutation,
  useUpdateQuotationSectionPresetMutation,
  useDeleteQuotationSectionPresetMutation,
  useGetQuotationTemplatesQuery,
  useGetQuotationTemplateQuery,
  useLazyGetQuotationTemplateQuery,
  useCreateQuotationTemplateMutation,
} from './api/endpoints/sales';

export {
  useGetStockValuationQuery,
  useGetConsumptionQuery,
  useGetJobProfitabilityQuery,
  useGetSupplierTraceabilityQuery,
  useGetInventoryByWarehouseQuery,
  useGetInventoryByWarehousePageQuery,
  useGetStockIntegrityQuery,
  useGetStockIntegrityPageQuery,
  useGetStockExceptionsQuery,
  useGetStockExceptionApprovalsQuery,
  useGetStockAdjustmentsQuery,
  useGetStockCountSessionsReportQuery,
  useLazyGetMonthlyJobSummaryQuery,
  useLazyGetMaterialConsumptionQuery,
  useUpdateStockExceptionApprovalMutation,
  type InventoryByWarehouseResponse,
  type InventoryByWarehouseRow,
  type InventoryByWarehouseWarehouseCol,
  type JobProfitabilityResponse,
  type JobProfitabilityRow,
  type StockAdjustmentsResponse,
  type StockAdjustmentRow,
  type StockExceptionApprovalsResponse,
  type StockExceptionApprovalRow,
  type StockCountSessionsReportResponse,
  type StockCountSessionReportRow,
  type StockCountSessionMaterialReportRow,
  type StockCountSessionWarehouseReportRow,
  type StockExceptionsResponse,
  type StockExceptionRow,
  type SupplierTraceabilityResponse,
  type SupplierTraceabilityRow,
  type StockIntegrityResponse,
  type StockIntegrityRow,
} from './api/endpoints/reports';

export {
  useGetTransactionsByJobQuery,
  useAddTransactionMutation,
  useAddBatchTransactionMutation,
  useDeleteTransactionMutation,
  useTransferStockMutation,
  useGetTransferLedgerQuery,
  useGetTransferLedgerPageQuery,
  TRANSFER_LEDGER_PAGE_SIZE_OPTIONS,
  useWarehouseTransferStockMutation,
  useGetWarehouseTransferLedgerQuery,
  useGetWarehouseTransferLedgerPageQuery,
  useGetWarehouseTransferQuery,
  useLazyGetWarehouseTransferQuery,
  useDeleteWarehouseTransferMutation,
  WAREHOUSE_TRANSFER_PAGE_SIZE_OPTIONS,
  useGetDispatchEntryQuery,
  useGetDispatchEntryRevisionsQuery,
  useGetNonStockReconcileDataQuery,
  useGetNonStockReconcileHistoryPageQuery,
  useReconcileNonStockMutation,
  useRequestManualStockAdjustmentMutation,
} from './api/endpoints/transactions';

export type { DispatchEntryRevisionRow, DispatchRevisionLineDto } from './api/endpoints/transactions';

export {
  useGetSuppliersQuery,
  useGetSuppliersPageQuery,
  useLazyGetSuppliersPageQuery,
  useGetSupplierByIdQuery,
  useGetPayableLedgersQuery,
  useLazyGetSupplierByIdQuery,
  useCreateSupplierMutation,
  useUpdateSupplierMutation,
  useDeleteSupplierMutation,
  useSyncSuppliersFromPartyApiMutation,
  useBulkImportSuppliersMutation,
  useLazyGetSuppliersForExportQuery,
  useGetSuppliersForExportQuery,
  SUPPLIER_PAGE_SIZE_OPTIONS,
  type Supplier,
  type SupplierPayableLink,
  type PayableLedgerOption,
  type PayableLedgerBody,
  type SuppliersListParams,
  type SuppliersListResponse,
  type SupplierSourceFilter,
} from './api/endpoints/suppliers';

export {
  useGetDispatchEntriesQuery,
  useGetDispatchEntriesPageQuery,
  DISPATCH_ENTRY_PAGE_SIZE_OPTIONS,
  useDeleteDeliveryNoteMutation,
  useReceiveDeliveryNoteMutation,
  type DispatchEntry,
} from './api/endpoints/dispatch';

export {
  useGetReceiptEntriesQuery,
  useGetReceiptEntriesPageQuery,
  RECEIPT_ENTRY_PAGE_SIZE_OPTIONS,
  useGetReceiptEntryQuery,
  useLazyGetReceiptAdjustmentImpactQuery,
  useDeleteReceiptEntryMutation,
  useCancelReceiptEntryMutation,
  useAdjustReceiptEntryMutation,
  useCorrectReceiptLinesMutation,
  useGetReceiptCorrectionHistoryQuery,
} from './api/endpoints/receipts';

export {
  useGetOpenLocalPurchaseOrdersQuery,
  useGetNextLocalPurchaseOrderNumberQuery,
  useGetLocalPurchaseOrderQuery,
  useCreateLocalPurchaseOrderMutation,
  useUpdateLocalPurchaseOrderMutation,
  useDeleteLocalPurchaseOrderMutation,
  type LocalPurchaseOrderDetail,
  type LocalPurchaseOrderLine,
  type LocalPurchaseOrderStatusFilter,
} from './api/endpoints/localPurchaseOrders';

export {
  useGetUnitsQuery,
  useCreateUnitMutation,
  useUpdateUnitMutation,
  useDeleteUnitMutation,
  type Unit,
} from './api/endpoints/units';

export {
  useGetCategoriesQuery,
  useCreateCategoryMutation,
  useUpdateCategoryMutation,
  useDeleteCategoryMutation,
  type Category,
} from './api/endpoints/categories';

export {
  useGetWarehousesQuery,
  useCreateWarehouseMutation,
  useUpdateWarehouseMutation,
  useDeleteWarehouseMutation,
  type Warehouse,
} from './api/endpoints/warehouses';

export {
  useGetStockCountSessionsQuery,
  useGetStockCountSessionByIdQuery,
  useCreateStockCountSessionMutation,
  useUpdateStockCountSessionMutation,
  useSubmitStockCountSessionMutation,
  type StockCountSessionDto,
  type StockCountSessionLineDto,
  type StockCountSessionRevisionDto,
} from './api/endpoints/stockCountSessions';

export {
  useGetMaterialLogsQuery,
  useGetPriceLogsQuery,
  useGetMaterialSupplierLogQuery,
  useCreateMaterialLogMutation,
  useCreatePriceLogMutation,
  type SupplierLogSupplier,
} from './api/endpoints/materialLogs';

export {
  useGetHrEmployeesQuery,
  useGetHrEmployeesPageQuery,
  useGetHrEmployeesForExportQuery,
  useLazyGetHrEmployeesForExportQuery,
  useGetHrSchedulesQuery,
  useGetHrSchedulesPageQuery,
  useGetHrSchedulesForMonthQuery,
  useGetHrAttendanceOverviewQuery,
  useGetHrLeaveStatsQuery,
  useGetHrPendingCompensationQuery,
  useGetHrDocumentTypesQuery,
  useGetHrEmployeeTypeSettingsQuery,
  useGetHrExpertisesQuery,
  type HrEmployee,
  type HrEmployeesListParams,
  type HrLeaveStats,
  type HrPendingCompensationResponse,
} from './api/endpoints/hr';
