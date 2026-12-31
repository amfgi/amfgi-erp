'use client';

import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';

import {
  budgetActualRows,
  costingTotals,
  dispatchDateKeys,
  unitTotals,
  type CostingMethod,
  type MaterialBudget,
  type MaterialConsumption,
} from '@/lib/jobs/jobCosting';
import { readApiJson } from '@/lib/utils/readApiResponse';
import { useCalculateJobCostEngineMutation } from '@/store/hooks';

type CostingData = {
  job: { id: string; jobNumber: string; description: string | null; customer: string | null };
  consumption: MaterialConsumption[];
  totalCost: number;
  jobsIncluded: string[];
  jobCosts: Array<{ jobId: string; cost: number }>;
};

type Budget = { materials: Map<string, MaterialBudget>; total: number };

const PRICING_MODE = { FIFO: 'FIFO', MOVING_AVERAGE: 'MOVING_AVERAGE', CURRENT_PRICE: 'CURRENT' } as const;

function budgetProblem(error: unknown) {
  const message =
    (error as { data?: { error?: unknown } } | null)?.data?.error ?? (error instanceof Error ? error.message : null);
  if (message === 'No active job items found for this contract') {
    return 'No budget items defined yet. Configure the job budget to see budget vs consumption.';
  }
  if (message === 'Forbidden') return 'You do not have permission to view the job budget.';
  return typeof message === 'string' && message ? message : 'Unable to compute budget';
}

/**
 * Quoted budget and actual consumption of a job.
 * The budget is always the whole parent job's. The consumption is of `jobIds`, or of this one job on a variation.
 */
export function useJobCosting({ jobId, jobIds, ready }: {
  jobId: string;
  /** The parent job and variations to count. Undefined on a variation. Empty counts nothing. */
  jobIds: string[] | undefined;
  /** False while the jobs to count are still loading. */
  ready: boolean;
}) {
  const [calculateBudget] = useCalculateJobCostEngineMutation();
  const [method, setMethod] = useState<CostingMethod>('FIFO');
  const [consumption, setConsumption] = useState<{ key: string; data: CostingData | null } | null>(null);
  const [budget, setBudget] = useState<{ method: CostingMethod; value: Budget | null; problem: string | null } | null>(null);

  const nothingPicked = jobIds?.length === 0;
  const scope = jobIds ? [...jobIds].sort().join(',') : '';
  const key = `${method}|${scope}`;

  useEffect(() => {
    if (!ready || nothingPicked) return;
    let stale = false;
    const params = new URLSearchParams({ method });
    for (const id of scope.split(',').filter(Boolean)) params.append('variationIds', id);
    void (async () => {
      const res = await fetch(`/api/jobs/${jobId}/consumption-costing?${params}`, { cache: 'no-store' }).catch(() => null);
      const json = res ? await readApiJson<CostingData>(res) : null;
      if (stale) return;
      const data = res?.ok && json?.data ? json.data : null;
      if (!data) toast.error(json?.error ?? 'Error loading consumption data');
      setConsumption({ key: `${method}|${scope}`, data });
    })();
    return () => {
      stale = true;
    };
  }, [jobId, method, scope, ready, nothingPicked]);

  useEffect(() => {
    let stale = false;
    void (async () => {
      try {
        const result = await calculateBudget({ jobId, pricingMode: PRICING_MODE[method] }).unwrap();
        const materials = new Map<string, MaterialBudget>();
        for (const material of result.items.flatMap((item) => item.materials)) {
          const row = materials.get(material.materialId);
          materials.set(material.materialId, {
            qty: (row?.qty ?? 0) + material.estimatedBaseQuantity,
            cost: (row?.cost ?? 0) + material.quotedCost,
            name: material.materialName || row?.name || '',
            unit: material.baseUnit || row?.unit || '',
          });
        }
        if (!stale) setBudget({ method, value: { materials, total: result.summary.totalQuotedMaterialCost }, problem: null });
      } catch (error) {
        if (!stale) setBudget({ method, value: null, problem: budgetProblem(error) });
      }
    })();
    return () => {
      stale = true;
    };
  }, [calculateBudget, jobId, method]);

  const loading = budget?.method !== method || (!nothingPicked && consumption?.key !== key);
  const data = nothingPicked || consumption?.key !== key ? null : consumption.data;
  const value = budget?.method === method ? budget.value : null;

  return useMemo(() => {
    const rows = budgetActualRows(value?.materials ?? new Map(), data?.consumption ?? []);
    return {
      method,
      setMethod,
      loading,
      data,
      rows,
      totals: costingTotals(value?.total ?? 0, data?.totalCost ?? 0),
      dateKeys: dispatchDateKeys(rows),
      unitTotals: unitTotals(rows),
      hasBudget: value !== null,
      budgetProblem: budget?.method === method ? budget.problem : null,
    };
  }, [budget, data, loading, method, value]);
}

export type JobCosting = ReturnType<typeof useJobCosting>;
