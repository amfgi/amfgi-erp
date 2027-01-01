/**
 * Seed script — Prisma PostgreSQL version
 * Bootstraps the shared database with comprehensive test data:
 *   • Companies: AMFGI, K&M (with profiles: address, phone, email)
 *   • Company Print Templates: Delivery note + work schedule layouts ready for print builder and daily schedule printing
 *   • System roles: Admin, Employee (self-service); demo custom roles: Manager, Store Keeper, HR
 *   • Users: Super Admin, AMFGI Manager, Store Keeper
 *   • Per-company: Units, Categories, Warehouses
 *   • Per-company: Materials with stock batches, logs, transactions (STOCK_IN)
 *   • Per-company: Customers, Suppliers, Jobs (parent contracts + variations; budget JobItems on parent only; contactsJson + contactPerson, LPO/quotation demo)
 *   • Companies: externalCompanyId (SEED-AMFGI / SEED-KM) for integration playground smoke tests
 *   • Per-company: Sample dispatch entries and 3+ delivery notes (`DeliveryNote` + linked STOCK_OUT)
 *   • Delivery Notes: Structured with dynamic fields for template rendering
 *   • HR Workforce: 30 employees (driver, office, hybrid, worker) with per-employee visa, documents, compensation, leave
 *   • HR Attendance: all employee types on 6 schedule days (Present/Absent; 8h office/hybrid, 9h driver/worker)
 *   • Employee self-service demo logins linked to seeded employees
 *   • Schedule notes + driver trip plan demo data
 *
 * Features:
 *   - Print template builder ready (delivery note + work schedule templates pre-configured)
 *   - Delivery note and work schedule printing with company letterhead support
 *   - FIFO stock consumption tracking with batch costing
 *   - Job variations for site/dispatch scope; material budget lines stay on the parent contract (matches /stock/job-budget and cost engine)
 *
 * Run with: npx tsx scripts/seed.ts
 */

import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { createPostgresAdapter } from '../lib/db/postgresAdapter';
import { resolveDatabaseUrlForScripts } from '../lib/db/resolveDatabaseUrl';
import { ensureDefaultEmployeeDocumentTypes } from '../lib/hr/defaultDocumentTypes';
import { ensureAllSystemRoles, ensureCustomRoleFromPreset, type SystemRolePreset } from '../lib/auth/systemRoles';
import { ROLE_PRESETS } from '../lib/permissions';
import { type EmployeeTypeSettingsMap } from '../lib/hr/employeeTypeSettings';
import { buildWorkforceProfileExtension, parseWorkforceProfile, type WorkforceEmployeeType } from '../lib/hr/workforceProfile';
import { parsePartyListDateInput } from '../lib/partyListsApi';
import { mergeStockControlSettingsIntoCompanySettings } from '../lib/stock-control/settings';
import { buildTransactionActorFields } from '../lib/utils/auditActor';
import { decimalToNumberOrZero } from '../lib/utils/decimal';
import { companySeedPrintTemplates } from './seed-print-templates';

const databaseUrl = resolveDatabaseUrlForScripts('seed');

const prisma = new PrismaClient({
  adapter: createPostgresAdapter(databaseUrl),
  log: ['error', 'warn'],
});

const systemActorFields = buildTransactionActorFields(null, 'System Seed');

/** Seed companies use 8h basic for office/hybrid and 9h for driver/worker (matches payroll demo). */
const SEED_EMPLOYEE_TYPE_SETTINGS: EmployeeTypeSettingsMap = {
  OFFICE_STAFF: {
    basicHoursPerDay: 8,
    dutyStart: '09:00',
    dutyEnd: '18:00',
    breakStart: '13:00',
    breakEnd: '14:00',
  },
  HYBRID_STAFF: {
    basicHoursPerDay: 8,
    dutyStart: '08:00',
    dutyEnd: '17:00',
    breakStart: '13:00',
    breakEnd: '14:00',
  },
  DRIVER: {
    basicHoursPerDay: 9,
    dutyStart: '07:00',
    dutyEnd: '17:00',
    breakStart: '12:00',
    breakEnd: '13:00',
  },
  LABOUR_WORKER: {
    basicHoursPerDay: 9,
    dutyStart: '08:00',
    dutyEnd: '17:00',
    breakStart: '12:00',
    breakEnd: '13:00',
  },
};

function seedBasicHoursForType(employeeType: WorkforceEmployeeType): number {
  return SEED_EMPLOYEE_TYPE_SETTINGS[employeeType].basicHoursPerDay;
}

function workforceTypeFromEmployee(profileExtension: unknown): WorkforceEmployeeType {
  return parseWorkforceProfile(profileExtension).employeeType;
}

function addUtcDays(base: Date, days: number): Date {
  const next = new Date(base);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function dateOnlyYmd(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

/** Demo custom roles always pick up the latest ROLE_PRESETS on re-seed. */
async function seedDemoCustomRole(slug: string, name: string, preset: SystemRolePreset) {
  const role = await ensureCustomRoleFromPreset(prisma, slug, name, preset);
  return prisma.role.update({
    where: { id: role.id },
    data: { permissions: [...ROLE_PRESETS[preset]] },
  });
}

const DEFAULT_OPERATIONAL_SETTINGS: Prisma.InputJsonValue = {
  inventoryValuationMethod: 'FIFO',
  currencyCode: 'AED',
  allowNegativeStock: false,
  stockDispatchPolicy: 'BLOCK_IF_INSUFFICIENT',
  stockReservationMode: 'SOFT',
  autoCreateStockBatches: true,
};

async function setMaterialWarehouseStock(args: {
  companyId: string;
  materialId: string;
  warehouseId: string;
  currentStock: number;
}) {
  await prisma.materialWarehouseStock.upsert({
    where: {
      companyId_materialId_warehouseId: {
        companyId: args.companyId,
        materialId: args.materialId,
        warehouseId: args.warehouseId,
      },
    },
    update: {
      currentStock: args.currentStock,
    },
    create: {
      companyId: args.companyId,
      materialId: args.materialId,
      warehouseId: args.warehouseId,
      currentStock: args.currentStock,
    },
  });
}

async function createSeedStockIn(args: {
  companyId: string;
  materialId: string;
  warehouseId: string;
  quantity: number;
  unitCost: number;
  date: Date;
  notes: string;
  receiptNumber: string;
  batchNumber: string;
  supplier?: string | null;
  supplierId?: string | null;
}) {
  const batch = await prisma.stockBatch.create({
    data: {
      companyId: args.companyId,
      materialId: args.materialId,
      warehouseId: args.warehouseId,
      batchNumber: args.batchNumber,
      quantityReceived: args.quantity,
      quantityAvailable: args.quantity,
      unitCost: args.unitCost,
      totalCost: args.quantity * args.unitCost,
      supplier: args.supplier ?? null,
      supplierId: args.supplierId ?? null,
      receivedDate: args.date,
      receiptNumber: args.receiptNumber,
      notes: args.notes,
    },
  });

  const transaction = await prisma.transaction.create({
    data: {
      companyId: args.companyId,
      type: 'STOCK_IN',
      materialId: args.materialId,
      warehouseId: args.warehouseId,
      quantity: args.quantity,
      totalCost: args.quantity * args.unitCost,
      averageCost: args.unitCost,
      ...systemActorFields,
      date: args.date,
      notes: args.notes,
    },
  });

  await prisma.transactionBatch.create({
    data: {
      transactionId: transaction.id,
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      quantityFromBatch: args.quantity,
      unitCost: args.unitCost,
      costAmount: args.quantity * args.unitCost,
    },
  });

  return { batch, transaction };
}

async function createSeedStockOut(args: {
  companyId: string;
  materialId: string;
  warehouseId: string;
  quantity: number;
  unitCostHint: number;
  date: Date;
  notes: string;
  jobId?: string | null;
  isDeliveryNote?: boolean;
  deliveryNoteId?: string | null;
}) {
  const batches = await prisma.stockBatch.findMany({
    where: {
      companyId: args.companyId,
      materialId: args.materialId,
      warehouseId: args.warehouseId,
      quantityAvailable: { gt: 0 },
    },
    orderBy: [{ receivedDate: 'asc' }, { createdAt: 'asc' }],
  });

  let remaining = args.quantity;
  let totalCost = 0;
  const usage: Array<{
    batchId: string;
    batchNumber: string;
    quantity: number;
    unitCost: number;
    costAmount: number;
  }> = [];

  for (const batch of batches) {
    if (remaining <= 0) break;
    const available = decimalToNumberOrZero(batch.quantityAvailable);
    if (available <= 0) continue;
    const quantityFromBatch = Math.min(remaining, available);
    const unitCost = decimalToNumberOrZero(batch.unitCost) || args.unitCostHint;
    const costAmount = quantityFromBatch * unitCost;
    usage.push({
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      quantity: quantityFromBatch,
      unitCost,
      costAmount,
    });
    totalCost += costAmount;
    remaining -= quantityFromBatch;
  }

  if (remaining > 0.0001) {
    throw new Error(`Insufficient seeded batch stock for material ${args.materialId} in warehouse ${args.warehouseId}`);
  }

  const averageCost = args.quantity > 0 ? totalCost / args.quantity : args.unitCostHint;
  const transaction = await prisma.transaction.create({
    data: {
      companyId: args.companyId,
      type: 'STOCK_OUT',
      materialId: args.materialId,
      warehouseId: args.warehouseId,
      quantity: args.quantity,
      jobId: args.jobId ?? null,
      totalCost,
      averageCost,
      ...systemActorFields,
      date: args.date,
      notes: args.notes,
      isDeliveryNote: args.isDeliveryNote ?? false,
      ...(args.deliveryNoteId ? { deliveryNoteId: args.deliveryNoteId } : {}),
    },
  });

  for (const item of usage) {
    await prisma.transactionBatch.create({
      data: {
        transactionId: transaction.id,
        batchId: item.batchId,
        batchNumber: item.batchNumber,
        quantityFromBatch: item.quantity,
        unitCost: item.unitCost,
        costAmount: item.costAmount,
      },
    });

    await prisma.stockBatch.update({
      where: { id: item.batchId },
      data: {
        quantityAvailable: {
          decrement: item.quantity,
        },
      },
    });
  }

  await prisma.material.update({
    where: { companyId_id: { companyId: args.companyId, id: args.materialId } },
    data: {
      currentStock: {
        decrement: args.quantity,
      },
    },
  });

  await prisma.materialWarehouseStock.update({
    where: {
      companyId_materialId_warehouseId: {
        companyId: args.companyId,
        materialId: args.materialId,
        warehouseId: args.warehouseId,
      },
    },
    data: {
      currentStock: {
        decrement: args.quantity,
      },
    },
  });

  return transaction;
}

async function seedFormulaLibraryVersion(args: {
  companyId: string;
  formulaLibraryId: string;
  versionNumber: number;
  name: string;
  slug: string;
  fabricationType: string;
  description?: string | null;
  specificationSchema: Prisma.InputJsonValue;
  formulaConfig: Prisma.InputJsonValue;
  changeNote?: string | null;
}) {
  await prisma.formulaLibraryVersion.upsert({
    where: {
      companyId_formulaLibraryId_versionNumber: {
        companyId: args.companyId,
        formulaLibraryId: args.formulaLibraryId,
        versionNumber: args.versionNumber,
      },
    },
    update: {
      name: args.name,
      slug: args.slug,
      fabricationType: args.fabricationType,
      description: args.description ?? null,
      specificationSchema: args.specificationSchema,
      formulaConfig: args.formulaConfig,
      changeNote: args.changeNote ?? null,
      createdBy: 'System Seed',
    },
    create: {
      companyId: args.companyId,
      formulaLibraryId: args.formulaLibraryId,
      versionNumber: args.versionNumber,
      name: args.name,
      slug: args.slug,
      fabricationType: args.fabricationType,
      description: args.description ?? null,
      specificationSchema: args.specificationSchema,
      formulaConfig: args.formulaConfig,
      changeNote: args.changeNote ?? null,
      createdBy: 'System Seed',
    },
  });
}

interface MaterialDef {
  name: string;
  description?: string;
  unit: string;
  category: string;
  warehouse: string;
  stockType: string;
  externalItemName: string;
  currentStock: number;
  unitCost: number;
  reorderLevel?: number;
}

/** Matches party lists API `contacts[]` shape (API-party-lists.md) */
interface PartyContactSeed {
  contact_name: string;
  email?: string | null;
  phone?: string | null;
  sort_order?: number;
}

/** Party API–aligned customer seed (plus optional AMFGI `address`) */
interface CustomerDef {
  name: string;
  email?: string | null;
  address?: string | null;
  trade_license_number?: string | null;
  trade_license_authority?: string | null;
  trade_license_expiry?: string | null;
  trn_number?: string | null;
  trn_expiry?: string | null;
  contacts?: PartyContactSeed[];
}

/** Party API–aligned supplier seed + AMFGI city/country/address */
interface SupplierDef {
  name: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  trade_license_number?: string | null;
  trade_license_authority?: string | null;
  trade_license_expiry?: string | null;
  trn_number?: string | null;
  trn_expiry?: string | null;
  contacts?: PartyContactSeed[];
}

/** Same shape as job form / PM sync `contactsJson` (label, name, number, email, designation) */
interface JobContactSeed {
  label?: string;
  name: string;
  email?: string | null;
  number?: string | null;
  designation?: string | null;
}

type SeedPartyContactJson = {
  id?: number;
  contact_name?: string;
  email?: string | null;
  phone?: string | null;
  sort_order?: number;
  created_at?: string;
};

interface JobDef {
  jobNumber: string;
  description?: string;
  site?: string;
  /** Stored on `Job.contactPerson` (first contact name used if omitted) */
  contactPerson?: string;
  salesPerson?: string;
  address?: string;
  projectName?: string;
  projectDetails?: string;
  quotationNumber?: string;
  lpoNumber?: string;
  lpoValue?: number;
  contacts?: JobContactSeed[];
  variations?: Array<{
    suffix: string;
    description?: string;
  }>;
}

function jobContactsToJson(contacts: JobContactSeed[] | undefined): object {
  if (!contacts?.length) return [] as object;
  const rows = contacts.map((c) => {
    const o: Record<string, string> = { name: c.name.trim() };
    if (c.label?.trim()) o.label = c.label.trim();
    if (c.email?.trim()) o.email = c.email.trim();
    if (c.number?.trim()) o.number = c.number.trim();
    if (c.designation?.trim()) o.designation = c.designation.trim();
    return o;
  });
  return JSON.parse(JSON.stringify(rows)) as object;
}

type SeedJobContactJson = {
  label?: string;
  name?: string;
  email?: string | null;
  number?: string | null;
  designation?: string | null;
};

function seedJobContactsCreate(contacts: SeedJobContactJson[]) {
  if (contacts.length === 0) return undefined;
  return {
    create: contacts
      .map((contact, index) => ({
        label: contact.label?.trim() || null,
        name: contact.name?.trim() || '',
        email: contact.email?.trim() || null,
        number: contact.number?.trim() || null,
        designation: contact.designation?.trim() || null,
        sortOrder: index,
      }))
      .filter((contact) => contact.name !== ''),
  };
}

function seedPartyContactsCreate(contacts: SeedPartyContactJson[]) {
  if (contacts.length === 0) return undefined;
  return {
    create: contacts.map((contact) => ({
      externalContactId: contact.id ?? null,
      contactName: String(contact.contact_name ?? ''),
      email: contact.email ?? null,
      phone: contact.phone ?? null,
      sortOrder: contact.sort_order ?? 0,
      externalCreatedAt: contact.created_at ?? null,
    })),
  };
}

function primaryJobContactPersonFromSeed(j: JobDef): string | null {
  if (j.contactPerson?.trim()) return j.contactPerson.trim();
  const first = j.contacts?.find((c) => c.name?.trim());
  return first?.name?.trim() || null;
}

function buildJobUpsertPayload(
  j: JobDef,
  customerId: string,
  extras: { parentJobId?: string | null; jobNumberOverride?: string; isVariation?: boolean }
) {
  const jobNumber = extras.jobNumberOverride ?? j.jobNumber;
  const isVar = extras.isVariation ?? false;
  const contactsJson = isVar ? jobContactsToJson(undefined) : jobContactsToJson(j.contacts);
  return {
    jobNumber,
    customerId,
    description: j.description || '',
    site: j.site ?? null,
    address: isVar ? null : j.address?.trim() || null,
    status: 'ACTIVE' as const,
    contactPerson: isVar ? null : primaryJobContactPersonFromSeed(j),
    salesPerson: isVar ? null : j.salesPerson?.trim() || null,
    contacts: seedJobContactsCreate(contactsJson as SeedJobContactJson[]),
    projectName: isVar ? null : j.projectName?.trim() || null,
    projectDetails: isVar ? null : j.projectDetails?.trim() || null,
    quotationNumber: isVar ? null : j.quotationNumber?.trim() || null,
    lpoNumber: isVar ? null : j.lpoNumber?.trim() || null,
    lpoValue: isVar ? null : (j.lpoValue ?? null),
    parentJobId: extras.parentJobId ?? null,
    createdBy: 'System Seed',
    createdAt: new Date(),
  };
}

async function seedCompanyData(
  companyId: string,
  companyName: string,
  materials: MaterialDef[],
  customers: CustomerDef[],
  suppliers: SupplierDef[],
  jobs: JobDef[],
) {
  console.log(`\n  Seeding ${companyName} company data…`);

  // Create customers first (so jobs can reference them)
  let firstCustomerId: string | null = null;
  for (const c of customers) {
    const existing = await prisma.customer.findFirst({
      where: { companyId, name: c.name },
    });
    const customer = existing
      ? await prisma.customer.update({
          where: { id: existing.id },
          data: { isActive: true },
        })
      : await prisma.customer.create({
          data: (() => {
            const sorted = [...(c.contacts ?? [])].sort(
              (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
            );
            const primary = sorted[0];
            const contactsJson =
              c.contacts?.map((x, i) => ({
                contact_name: x.contact_name,
                email: x.email ?? null,
                phone: x.phone ?? null,
                sort_order: x.sort_order ?? i,
              })) ?? [];
            return {
              companyId,
              name: c.name,
              email: c.email?.trim() || null,
              address: c.address?.trim() || null,
              contactPerson: primary?.contact_name?.trim() || null,
              phone: primary?.phone?.trim() || null,
              tradeLicenseNumber: c.trade_license_number?.trim() || null,
              tradeLicenseAuthority: c.trade_license_authority?.trim() || null,
              tradeLicenseExpiry: parsePartyListDateInput(c.trade_license_expiry ?? undefined),
              trnNumber: c.trn_number?.trim() || null,
              trnExpiry: parsePartyListDateInput(c.trn_expiry ?? undefined),
              isActive: true,
              source: 'LOCAL' as const,
              externalPartyId: null,
              contacts: seedPartyContactsCreate(contactsJson as SeedPartyContactJson[]),
            };
          })(),
        });
    if (!firstCustomerId) firstCustomerId = customer.id;
  }

  // Create units
  const unitNames = new Set<string>();
  materials.forEach((m) => unitNames.add(m.unit));
  if (companyName === 'AMFGI') {
    unitNames.add('drum');
    unitNames.add('pallet');
  }

  const createdUnits: Record<string, string> = {};
  for (const unitName of unitNames) {
    const unit = await prisma.unit.upsert({
      where: { companyId_name: { companyId, name: unitName } },
      update: { isActive: true },
      create: { companyId, name: unitName, isActive: true },
    });
    createdUnits[unitName] = unit.id;
  }

  // Create warehouses used by material seeds
  const warehouseNames = Array.from(new Set(materials.map((m) => m.warehouse).filter((name) => name.trim())));
  const warehouseByName = new Map<string, { id: string; name: string }>();
  for (const warehouseName of warehouseNames) {
    const warehouse = await prisma.warehouse.upsert({
      where: { companyId_name: { companyId, name: warehouseName } },
      update: { isActive: true, isSystem: false },
      create: {
        companyId,
        name: warehouseName,
        isActive: true,
        isSystem: false,
      },
    });
    warehouseByName.set(warehouseName, { id: warehouse.id, name: warehouse.name });
  }

  // Create materials with stock batches and logs
  const createdMaterials: Record<string, string> = {};
  for (const m of materials) {
    const seededWarehouse = warehouseByName.get(m.warehouse);
    if (!seededWarehouse) {
      throw new Error(`Warehouse "${m.warehouse}" is missing for ${companyName} seed.`);
    }
    const material = await prisma.material.upsert({
      where: { companyId_name: { companyId, name: m.name } },
      update: {
        unit: m.unit,
        currentStock: m.currentStock,
        unitCost: m.unitCost,
        warehouse: seededWarehouse.name,
        warehouseId: seededWarehouse.id,
        isActive: true,
      },
      create: {
        companyId,
        name: m.name,
        description: m.description,
        unit: m.unit,
        category: m.category,
        warehouse: seededWarehouse.name,
        warehouseId: seededWarehouse.id,
        stockType: m.stockType,
        externalItemName: m.externalItemName,
        currentStock: m.currentStock,
        unitCost: m.unitCost,
        reorderLevel: m.reorderLevel ?? 0,
        isActive: true,
      },
    });

    createdMaterials[m.name] = material.id;

    // Create material log
    await prisma.materialLog.create({
      data: {
        companyId,
        materialId: material.id,
        action: 'created',
        changes: {
          name: { from: null, to: m.name },
          unit: { from: null, to: m.unit },
        },
        changedBy: 'System Seed',
        timestamp: new Date(),
      },
    });

    // Create price log
    if (m.unitCost && m.unitCost > 0) {
      await prisma.priceLog.create({
        data: {
          companyId,
          materialId: material.id,
          previousPrice: 0,
          currentPrice: m.unitCost,
          source: 'manual',
          changedBy: 'System Seed',
          notes: 'Initial opening stock price',
          timestamp: new Date(),
        },
      });
    }

    await setMaterialWarehouseStock({
      companyId,
      materialId: material.id,
      warehouseId: seededWarehouse.id,
      currentStock: m.currentStock,
    });

    const batchNumber = `OPEN-${companyName.replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const receivedDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await createSeedStockIn({
      companyId,
      materialId: material.id,
      warehouseId: seededWarehouse.id,
      quantity: m.currentStock,
      unitCost: m.unitCost,
      date: receivedDate,
      receiptNumber: `GRN-OPEN-${companyName.slice(0, 2).toUpperCase()}-${material.name.replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}`,
      batchNumber,
      notes: `Opening stock for ${m.name}`,
      supplier: 'Opening Balance',
    });
  }

  // Material UOM: base row per material + AMFGI Acetone drum/pallet demo chain
  for (const m of materials) {
    const mid = createdMaterials[m.name];
    const unitRow = await prisma.unit.findUnique({
      where: { companyId_name: { companyId, name: m.unit } },
    });
    if (mid && unitRow) {
      const hasBase = await prisma.materialUom.findFirst({
        where: { materialId: mid, isBase: true },
      });
      if (!hasBase) {
        await prisma.materialUom.create({
          data: {
            companyId,
            materialId: mid,
            unitId: unitRow.id,
            isBase: true,
            parentUomId: null,
            factorToParent: 1,
          },
        });
      }
    }
  }

  if (companyName === 'AMFGI') {
    const acetoneId = createdMaterials['Acetone'];
    if (acetoneId) {
      const base = await prisma.materialUom.findFirst({
        where: { materialId: acetoneId, isBase: true },
      });
      const drumU = await prisma.unit.findUnique({
        where: { companyId_name: { companyId, name: 'drum' } },
      });
      const palletU = await prisma.unit.findUnique({
        where: { companyId_name: { companyId, name: 'pallet' } },
      });
      if (base && drumU && palletU) {
        const existingDrum = await prisma.materialUom.findFirst({
          where: { materialId: acetoneId, unitId: drumU.id },
        });
        if (!existingDrum) {
          const drum = await prisma.materialUom.create({
            data: {
              companyId,
              materialId: acetoneId,
              unitId: drumU.id,
              isBase: false,
              parentUomId: base.id,
              factorToParent: 190,
            },
          });
          await prisma.materialUom.create({
            data: {
              companyId,
              materialId: acetoneId,
              unitId: palletU.id,
              isBase: false,
              parentUomId: drum.id,
              factorToParent: 6,
            },
          });
        }
      }
    }
  }

  // Create suppliers
  for (const s of suppliers) {
    const existing = await prisma.supplier.findFirst({
      where: { companyId, name: s.name },
    });
    if (existing) {
      await prisma.supplier.update({
        where: { id: existing.id },
        data: { isActive: true },
      });
    } else {
      await prisma.supplier.create({
        data: (() => {
          const sorted = [...(s.contacts ?? [])].sort(
            (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
          );
          const primary = sorted[0];
          const contactsJson =
            s.contacts?.map((x, i) => ({
              contact_name: x.contact_name,
              email: x.email ?? null,
              phone: x.phone ?? null,
              sort_order: x.sort_order ?? i,
            })) ?? [];
          return {
            companyId,
            name: s.name,
            email: s.email?.trim() || null,
            address: s.address?.trim() || null,
            city: s.city?.trim() || null,
            country: s.country?.trim() || null,
            contactPerson: primary?.contact_name?.trim() || null,
            phone: primary?.phone?.trim() || null,
            tradeLicenseNumber: s.trade_license_number?.trim() || null,
            tradeLicenseAuthority: s.trade_license_authority?.trim() || null,
            tradeLicenseExpiry: parsePartyListDateInput(s.trade_license_expiry ?? undefined),
            trnNumber: s.trn_number?.trim() || null,
            trnExpiry: parsePartyListDateInput(s.trn_expiry ?? undefined),
            isActive: true,
            source: 'LOCAL' as const,
            externalPartyId: null,
            contacts: seedPartyContactsCreate(contactsJson as SeedPartyContactJson[]),
          };
        })(),
      });
    }
  }

  // Create parent contract jobs + variations (if customer exists). Budget lines are attached to parent jobs only (see seedJobCostingDemo).
  let firstJobId: string | null = null;
  if (firstCustomerId) {
    for (const j of jobs) {
      const mainPayload = buildJobUpsertPayload(j, firstCustomerId, {});
      const mainJob = await prisma.job.upsert({
        where: { companyId_jobNumber: { companyId, jobNumber: j.jobNumber } },
        update: {
          status: 'ACTIVE',
          description: mainPayload.description,
          site: mainPayload.site,
          address: mainPayload.address,
          contactPerson: mainPayload.contactPerson,
          salesPerson: mainPayload.salesPerson,
          projectName: mainPayload.projectName,
          projectDetails: mainPayload.projectDetails,
          quotationNumber: mainPayload.quotationNumber,
          lpoNumber: mainPayload.lpoNumber,
          lpoValue: mainPayload.lpoValue,
        },
        create: {
          companyId,
          ...mainPayload,
        },
      });
      await prisma.jobContact.deleteMany({
        where: { companyId, jobId: mainJob.id },
      });
      if (mainPayload.contacts?.create?.length) {
        await prisma.jobContact.createMany({
          data: mainPayload.contacts.create.map((contact) => ({
            companyId,
            jobId: mainJob.id,
            label: contact.label,
            name: contact.name,
            email: contact.email,
            number: contact.number,
            designation: contact.designation,
            sortOrder: contact.sortOrder,
          })),
        });
      }

      if (!firstJobId) firstJobId = mainJob.id;

      // Create variations if specified
      if (j.variations && j.variations.length > 0) {
        for (const variation of j.variations) {
          const variationNumber = `${j.jobNumber}-${variation.suffix}`;
          const varPayload = buildJobUpsertPayload(
            {
              ...j,
              description: variation.description || `${j.description} - ${variation.suffix}`,
            },
            firstCustomerId,
            {
              jobNumberOverride: variationNumber,
              parentJobId: mainJob.id,
              isVariation: true,
            }
          );
          await prisma.job.upsert({
            where: { companyId_jobNumber: { companyId, jobNumber: variationNumber } },
            update: {
              status: 'ACTIVE',
              description: varPayload.description,
              site: varPayload.site,
              parentJobId: mainJob.id,
            },
            create: {
              companyId,
              ...varPayload,
            },
          });
        }
      }
    }
  }

  // Create sample dispatch and delivery note transactions
  if (firstJobId && Object.keys(createdMaterials).length > 0) {
    const materialIds = Object.values(createdMaterials);
    const firstMaterialId = materialIds[0];
    const firstMaterialWarehouseName = materials[0]?.warehouse;
    const firstMaterialWarehouseId = firstMaterialWarehouseName
      ? warehouseByName.get(firstMaterialWarehouseName)?.id
      : null;
    if (!firstMaterialWarehouseId) {
      throw new Error(`Missing warehouse for seeded material ${materials[0]?.name ?? firstMaterialId}`);
    }
    await createSeedStockOut({
      companyId,
      materialId: firstMaterialId,
      warehouseId: firstMaterialWarehouseId,
      quantity: 50,
      unitCostHint: materials[0].unitCost,
      jobId: firstJobId,
      date: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      notes: 'Sample dispatch for job',
      isDeliveryNote: false,
    });

    // Create sample delivery note transactions (multiple to showcase templates)
    for (let dnNum = 1; dnNum <= 3; dnNum++) {
      const dnDate = new Date(Date.now() - (5 - dnNum) * 24 * 60 * 60 * 1000);
      const dnQuantity = 10 + dnNum * 5;

      const seedContactName =
        jobs[0]?.contactPerson?.trim() ||
        jobs[0]?.contacts?.find((c) => c.name?.trim())?.name?.trim() ||
        '';
      let dnNotes = `--- DELIVERY NOTE #${dnNum}`;
      if (seedContactName) {
        dnNotes += `\n--- DELIVERY CONTACT PERSON: ${seedContactName}`;
      }
      dnNotes += `\n--- DELIVERY NOTE ITEMS (For Printing) ---\n`;

      let customItemsJson: Prisma.InputJsonValue;
      if (companyName === 'AMFGI') {
        const line2Qty = Math.floor(dnQuantity / 2);
        dnNotes += `• ${materials[0].name} | ${dnQuantity}kg\n`;
        dnNotes += `• ${materials[1]?.name || 'Polyester Resin'} | ${line2Qty} kg`;
        customItemsJson = [
          { name: materials[0].name, unit: 'kg', qty: String(dnQuantity) },
          { name: materials[1]?.name || 'Polyester Resin', unit: 'kg', qty: String(line2Qty) },
        ];
      } else {
        const line2Qty = Math.floor(dnQuantity / 3);
        dnNotes += `• ${materials[0].name} | ${dnQuantity}m\n`;
        dnNotes += `• ${materials[1]?.name || 'Steel Plate'} | ${line2Qty} sheets`;
        customItemsJson = [
          { name: materials[0].name, unit: 'm', qty: String(dnQuantity) },
          { name: materials[1]?.name || 'Steel Plate', unit: 'sheets', qty: String(line2Qty) },
        ];
      }

      const deliveryNoteRow = await prisma.deliveryNote.create({
        data: {
          companyId,
          number: dnNum,
          jobId: firstJobId,
          date: dnDate,
          materialDispatchSkipped: false,
          documentNotes: `Sample seeded document notes for delivery note #${dnNum}.`,
          customItemsJson,
        },
      });

      await createSeedStockOut({
        companyId,
        materialId: firstMaterialId,
        warehouseId: firstMaterialWarehouseId,
        quantity: dnQuantity,
        unitCostHint: materials[0].unitCost,
        jobId: firstJobId,
        date: dnDate,
        notes: dnNotes,
        isDeliveryNote: true,
        deliveryNoteId: deliveryNoteRow.id,
      });
    }
  }

  console.log(
    `    ✓ ${materials.length} materials, ${customers.length} customers, ${suppliers.length} suppliers, ${jobs.length} jobs (+ sample dispatch & delivery notes)`
  );
}

async function seedJobCostingDemo(companyId: string) {
  async function syncJobItemAssignments(jobItemId: string, employeeIds: string[]) {
    await prisma.jobItemAssignment.deleteMany({
      where: {
        companyId,
        jobItemId,
      },
    });

    if (employeeIds.length === 0) return;

    await prisma.jobItemAssignment.createMany({
      data: employeeIds.map((employeeId, index) => ({
        companyId,
        jobItemId,
        employeeId,
        sortOrder: index,
      })),
    });
  }

  console.log('\nSeeding job budget and formula demo data...');

  await prisma.company.update({
    where: { id: companyId },
    data: {
      jobCostingSettings: mergeStockControlSettingsIntoCompanySettings(
        { nonWorkingWeekdays: [0] },
        { negativeEvidenceQtyThreshold: 10, negativeDecisionNoteQtyThreshold: 25 }
      ) as Prisma.InputJsonValue,
    },
  });

  const materials = await prisma.material.findMany({
    where: {
      companyId,
      name: {
        in: [
          'Fiberglass Mat 300gsm',
          'Unsaturated Polyester Resin',
          'MEKP Catalyst',
          'Gelcoat White',
          'Acetone',
        ],
      },
    },
  });
  const byName = new Map(materials.map((material) => [material.name, material]));
  const mat = byName.get('Fiberglass Mat 300gsm');
  const resin = byName.get('Unsaturated Polyester Resin');
  const catalyst = byName.get('MEKP Catalyst');
  const gelcoat = byName.get('Gelcoat White');
  const acetone = byName.get('Acetone');

  if (!mat || !resin || !catalyst || !gelcoat || !acetone) {
    console.log('  ! Skipped job budget demo (missing AMFGI demo materials)');
    return;
  }

  const grpFormulaName = 'GRP Lining - Walls and Floor';
  const grpFormulaSlug = 'grp-lining-wall-floor';
  const grpFormulaDescription =
    'Demo formula: walls and floor reuse shared rates, plus area-only access and overlap factors for GRP lining.';
  const grpSpecificationSchema = {
    version: 1,
    globalFields: [
      { key: 'mat_material_id', label: 'Fiberglass Mat Material', inputType: 'material', unit: 'kg', required: true },
      { key: 'resin_material_id', label: 'Resin Brand / Material', inputType: 'material', unit: 'kg', required: true },
      { key: 'catalyst_material_id', label: 'Catalyst Material', inputType: 'material', unit: 'ltr', required: true },
      { key: 'gelcoat_material_id', label: 'Gelcoat Brand / Material', inputType: 'material', unit: 'kg', required: true },
      { key: 'thickness_mm', label: 'Laminate Thickness', inputType: 'length', unit: 'mm', required: true },
      { key: 'mat_kg_per_sqm', label: 'Mat Consumption', inputType: 'number', unit: 'kg/sqm', required: true },
      { key: 'resin_kg_per_sqm', label: 'Resin Consumption', inputType: 'number', unit: 'kg/sqm', required: true },
      { key: 'catalyst_ltr_per_sqm', label: 'Catalyst Consumption', inputType: 'number', unit: 'ltr/sqm', required: true },
      { key: 'gelcoat_kg_per_sqm', label: 'Gelcoat Consumption', inputType: 'number', unit: 'kg/sqm', required: true },
    ],
    areas: [
      {
        key: 'walls',
        label: 'Walls',
        fields: [{ key: 'area_sqm', label: 'Wall Area', inputType: 'area', unit: 'sqm', required: true }],
      },
      {
        key: 'floor',
        label: 'Floor',
        fields: [{ key: 'area_sqm', label: 'Floor Area', inputType: 'area', unit: 'sqm', required: true }],
      },
    ],
  } as Prisma.InputJsonValue;
  const grpFormulaConfig = {
    version: 2,
    unitSystem: 'METRIC',
    variables: {
      thickness_factor: 'specs.global.thickness_mm / 4',
      production_allowance: '1.03',
      gelcoat_loss_factor: '1.05',
    },
    constants: [
      { key: 'thickness_factor', label: 'Thickness Factor', value: 'specs.global.thickness_mm / 4' },
      { key: 'production_allowance', label: 'Production Allowance', value: '1.03' },
      { key: 'gelcoat_loss_factor', label: 'Gelcoat Loss Factor', value: '1.05' },
    ],
    areas: [
      {
        key: 'walls',
        label: 'Walls',
        variables: {
          access_factor: '1.08',
          overlap_factor: '1.04',
        },
        materials: [
          { materialSelectorKey: 'mat_material_id', quantityExpression: 'area.area_sqm * specs.global.mat_kg_per_sqm * formula.thickness_factor * area.formula.overlap_factor * formula.production_allowance', wastePercent: 5 },
          { materialSelectorKey: 'resin_material_id', quantityExpression: 'area.area_sqm * specs.global.resin_kg_per_sqm * formula.thickness_factor * area.formula.access_factor * formula.production_allowance', wastePercent: 7 },
          { materialSelectorKey: 'catalyst_material_id', quantityExpression: 'area.area_sqm * specs.global.catalyst_ltr_per_sqm * area.formula.access_factor', wastePercent: 3 },
          { materialSelectorKey: 'gelcoat_material_id', quantityExpression: 'area.area_sqm * specs.global.gelcoat_kg_per_sqm * formula.gelcoat_loss_factor', wastePercent: 5 },
        ],
        labor: [
          {
            expertiseName: 'Lamination',
            quantityExpression: 'area.area_sqm * area.formula.access_factor',
            crewSizeExpression: '3',
            productivityPerWorkerPerDay: '18',
          },
          {
            expertiseName: 'Gelcoat',
            quantityExpression: 'area.area_sqm',
            crewSizeExpression: '2',
            productivityPerWorkerPerDay: '25',
          },
        ],
      },
      {
        key: 'floor',
        label: 'Floor',
        variables: {
          access_factor: '1',
          overlap_factor: '1.02',
        },
        materials: [
          { materialSelectorKey: 'mat_material_id', quantityExpression: 'area.area_sqm * specs.global.mat_kg_per_sqm * formula.thickness_factor * area.formula.overlap_factor * formula.production_allowance', wastePercent: 5 },
          { materialSelectorKey: 'resin_material_id', quantityExpression: 'area.area_sqm * specs.global.resin_kg_per_sqm * formula.thickness_factor * area.formula.access_factor * formula.production_allowance', wastePercent: 7 },
          { materialSelectorKey: 'catalyst_material_id', quantityExpression: 'area.area_sqm * specs.global.catalyst_ltr_per_sqm', wastePercent: 3 },
          { materialSelectorKey: 'gelcoat_material_id', quantityExpression: 'area.area_sqm * specs.global.gelcoat_kg_per_sqm * formula.gelcoat_loss_factor', wastePercent: 5 },
        ],
        labor: [
          {
            expertiseName: 'Lamination',
            quantityExpression: 'area.area_sqm',
            crewSizeExpression: '3',
            productivityPerWorkerPerDay: '20',
          },
          {
            expertiseName: 'Gelcoat',
            quantityExpression: 'area.area_sqm',
            crewSizeExpression: '2',
            productivityPerWorkerPerDay: '28',
          },
        ],
      },
    ],
  } as Prisma.InputJsonValue;

  const grpFormula = await prisma.formulaLibrary.upsert({
    where: { companyId_slug: { companyId, slug: grpFormulaSlug } },
    update: {
      name: grpFormulaName,
      fabricationType: 'GRP Lining',
      description: grpFormulaDescription,
      specificationSchema: grpSpecificationSchema,
      formulaConfig: grpFormulaConfig,
      isActive: true,
    },
    create: {
      companyId,
      name: grpFormulaName,
      slug: grpFormulaSlug,
      fabricationType: 'GRP Lining',
      description: grpFormulaDescription,
      specificationSchema: grpSpecificationSchema,
      formulaConfig: grpFormulaConfig,
      createdBy: 'System Seed',
      isActive: true,
    },
  });
  await seedFormulaLibraryVersion({
    companyId,
    formulaLibraryId: grpFormula.id,
    versionNumber: 1,
    name: grpFormulaName,
    slug: grpFormulaSlug,
    fabricationType: 'GRP Lining',
    description: grpFormulaDescription,
    specificationSchema: grpSpecificationSchema,
    formulaConfig: grpFormulaConfig,
    changeNote: 'Seeded demo formula aligned to the current builder model.',
  });

  const finishingFormulaName = 'GRP Final Finishing';
  const finishingFormulaSlug = 'grp-final-finishing';
  const finishingFormulaDescription =
    'Demo finishing formula: reusable global values plus an area-only buffing factor for final gelcoat and solvent usage.';
  const finishingSpecificationSchema = {
    version: 1,
    globalFields: [
      { key: 'gelcoat_material_id', label: 'Gelcoat Brand / Material', inputType: 'material', unit: 'kg', required: true },
      { key: 'acetone_material_id', label: 'Acetone / Solvent Material', inputType: 'material', unit: 'kg', required: true },
      { key: 'gelcoat_kg_per_sqm', label: 'Gelcoat Consumption', inputType: 'number', unit: 'kg/sqm', required: true },
      { key: 'acetone_kg_per_sqm', label: 'Acetone Consumption', inputType: 'number', unit: 'kg/sqm', required: true },
    ],
    areas: [
      {
        key: 'finish',
        label: 'Finish Area',
        fields: [{ key: 'area_sqm', label: 'Finish Area', inputType: 'area', unit: 'sqm', required: true }],
      },
    ],
  } as Prisma.InputJsonValue;
  const finishingFormulaConfig = {
    version: 2,
    unitSystem: 'METRIC',
    variables: {
      finishing_allowance: '1.04',
    },
    constants: [{ key: 'finishing_allowance', label: 'Finishing Allowance', value: '1.04' }],
    areas: [
      {
        key: 'finish',
        label: 'Finish Area',
        variables: {
          buffing_factor: '1.02',
        },
        materials: [
          { materialSelectorKey: 'gelcoat_material_id', quantityExpression: 'area.area_sqm * specs.global.gelcoat_kg_per_sqm * formula.finishing_allowance * area.formula.buffing_factor', wastePercent: 4 },
          { materialSelectorKey: 'acetone_material_id', quantityExpression: 'area.area_sqm * specs.global.acetone_kg_per_sqm * formula.finishing_allowance', wastePercent: 2 },
        ],
        labor: [
          {
            expertiseName: 'Finishing',
            quantityExpression: 'area.area_sqm',
            crewSizeExpression: '2',
            productivityPerWorkerPerDay: '30',
          },
        ],
      },
    ],
  } as Prisma.InputJsonValue;
  const finishingFormula = await prisma.formulaLibrary.upsert({
    where: { companyId_slug: { companyId, slug: finishingFormulaSlug } },
    update: {
      name: finishingFormulaName,
      fabricationType: 'GRP Finishing',
      description: finishingFormulaDescription,
      specificationSchema: finishingSpecificationSchema,
      formulaConfig: finishingFormulaConfig,
      isActive: true,
    },
    create: {
      companyId,
      name: finishingFormulaName,
      slug: finishingFormulaSlug,
      fabricationType: 'GRP Finishing',
      description: finishingFormulaDescription,
      specificationSchema: finishingSpecificationSchema,
      formulaConfig: finishingFormulaConfig,
      createdBy: 'System Seed',
      isActive: true,
    },
  });
  await seedFormulaLibraryVersion({
    companyId,
    formulaLibraryId: finishingFormula.id,
    versionNumber: 1,
    name: finishingFormulaName,
    slug: finishingFormulaSlug,
    fabricationType: 'GRP Finishing',
    description: finishingFormulaDescription,
    specificationSchema: finishingSpecificationSchema,
    formulaConfig: finishingFormulaConfig,
    changeNote: 'Seeded demo formula aligned to the current builder model.',
  });

  const variation = await prisma.job.findFirst({
    where: {
      companyId,
      jobNumber: 'JOB-2024-001-v2',
      parentJobId: { not: null },
    },
    select: { id: true, parentJobId: true },
  });
  if (!variation?.parentJobId) {
    console.log('  ! Skipped seeded job items (demo variation not found)');
    return;
  }
  const budgetJobId = variation.parentJobId;

  const assignedEmployees = await prisma.employee.findMany({
    where: { companyId, status: 'ACTIVE' },
    orderBy: { employeeCode: 'asc' },
    take: 8,
  });
  const assignedEmployeeIds = assignedEmployees.map((employee) => employee.id);

  const existingGrpItem = await prisma.jobItem.findFirst({
    where: { companyId, jobId: budgetJobId, name: 'Demo Item - Tank GRP Lining' },
  });
  const grpItemData = {
    companyId,
    jobId: budgetJobId,
    formulaLibraryId: grpFormula.id,
    name: 'Demo Item - Tank GRP Lining',
    description: 'Seeded example: walls and floor use the same formula with separate measurements.',
    specifications: {
      global: {
        mat_material_id: mat.id,
        resin_material_id: resin.id,
        catalyst_material_id: catalyst.id,
        gelcoat_material_id: gelcoat.id,
        thickness_mm: 4,
        mat_kg_per_sqm: 1.2,
        resin_kg_per_sqm: 2.5,
        catalyst_ltr_per_sqm: 0.06,
        gelcoat_kg_per_sqm: 0.35,
      },
      areas: {
        walls: {
          measurements: { area_sqm: 180 },
        },
        floor: {
          measurements: { area_sqm: 75 },
        },
      },
    } as Prisma.InputJsonValue,
    sortOrder: 1,
    isActive: true,
    createdBy: 'System Seed',
  };
  let grpItemId = existingGrpItem?.id;
  if (existingGrpItem) {
    await prisma.jobItem.update({ where: { id: existingGrpItem.id }, data: grpItemData });
  } else {
    const createdGrpItem = await prisma.jobItem.create({ data: grpItemData });
    grpItemId = createdGrpItem.id;
  }
  if (grpItemId) {
    await syncJobItemAssignments(grpItemId, assignedEmployeeIds);
  }

  const existingFinishItem = await prisma.jobItem.findFirst({
    where: { companyId, jobId: budgetJobId, name: 'Demo Item - Final Gelcoat Finish' },
  });
  const finishItemData = {
    companyId,
    jobId: budgetJobId,
    formulaLibraryId: finishingFormula.id,
    name: 'Demo Item - Final Gelcoat Finish',
    description: 'Seeded example: a second job item inside the same variation.',
    specifications: {
      global: {
        gelcoat_material_id: gelcoat.id,
        acetone_material_id: acetone.id,
        gelcoat_kg_per_sqm: 0.42,
        acetone_kg_per_sqm: 0.08,
      },
      areas: {
        finish: {
          measurements: { area_sqm: 255 },
        },
      },
    } as Prisma.InputJsonValue,
    sortOrder: 2,
    isActive: true,
    createdBy: 'System Seed',
  };
  let finishItemId = existingFinishItem?.id;
  if (existingFinishItem) {
    await prisma.jobItem.update({ where: { id: existingFinishItem.id }, data: finishItemData });
  } else {
    const createdFinishItem = await prisma.jobItem.create({ data: finishItemData });
    finishItemId = createdFinishItem.id;
  }
  if (finishItemId) {
    await syncJobItemAssignments(finishItemId, assignedEmployeeIds);
  }

  if (!mat.warehouseId || !resin.warehouseId || !gelcoat.warehouseId) {
    throw new Error('Seeded job costing demo materials must have warehouse assignments');
  }

  await createSeedStockOut({
    companyId,
    materialId: mat.id,
    warehouseId: mat.warehouseId,
    quantity: 260,
    unitCostHint: decimalToNumberOrZero(mat.unitCost),
    jobId: variation.id,
    date: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    notes: 'Demo actual issue for seeded job budget comparison',
    isDeliveryNote: false,
  });
  await createSeedStockOut({
    companyId,
    materialId: resin.id,
    warehouseId: resin.warehouseId,
    quantity: 610,
    unitCostHint: decimalToNumberOrZero(resin.unitCost),
    jobId: variation.id,
    date: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    notes: 'Demo actual issue for seeded job budget comparison',
    isDeliveryNote: false,
  });
  await createSeedStockOut({
    companyId,
    materialId: gelcoat.id,
    warehouseId: gelcoat.warehouseId,
    quantity: 145,
    unitCostHint: decimalToNumberOrZero(gelcoat.unitCost),
    jobId: variation.id,
    date: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    notes: 'Demo actual issue for seeded job budget comparison',
    isDeliveryNote: false,
  });

  console.log('  ✓ 2 formulas, 2 contract budget job items (parent), and variation dispatch rows');
}

function atTime(dateOnly: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map((x) => Number(x));
  return new Date(
    dateOnly.getFullYear(),
    dateOnly.getMonth(),
    dateOnly.getDate(),
    Number.isFinite(h) ? h : 0,
    Number.isFinite(m) ? m : 0,
    0,
    0
  );
}

function isMissingWorkScheduleNotesColumn(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2022' &&
    String(error.meta?.column ?? '').toLowerCase().includes('notes')
  );
}

async function upsertWorkScheduleCompat(args: {
  companyId: string;
  workDate: Date;
  notes: string | null;
  createdById: string;
}) {
  const withNotes = {
    where: { companyId_workDate: { companyId: args.companyId, workDate: args.workDate } },
    update: {
      notes: args.notes,
      status: 'PUBLISHED' as const,
      publishedAt: new Date(),
      createdById: args.createdById,
    },
    create: {
      companyId: args.companyId,
      workDate: args.workDate,
      notes: args.notes,
      status: 'PUBLISHED' as const,
      publishedAt: new Date(),
      createdById: args.createdById,
    },
  };

  try {
    return await prisma.workSchedule.upsert(withNotes as never);
  } catch (error) {
    if (!isMissingWorkScheduleNotesColumn(error)) throw error;
    const existingRows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM WorkSchedule
      WHERE companyId = ${args.companyId} AND workDate = ${args.workDate}
      LIMIT 1
    `;
    const publishedAt = new Date();

    if (existingRows[0]?.id) {
      await prisma.$executeRaw`
        UPDATE WorkSchedule
        SET
          status = ${'PUBLISHED'},
          publishedAt = ${publishedAt},
          createdById = ${args.createdById},
          updatedAt = NOW()
        WHERE id = ${existingRows[0].id}
      `;
      return { id: existingRows[0].id };
    }

    const scheduleId = randomUUID();
    await prisma.$executeRaw`
      INSERT INTO WorkSchedule (
        id,
        companyId,
        workDate,
        status,
        publishedAt,
        createdById,
        createdAt,
        updatedAt
      )
      VALUES (
        ${scheduleId},
        ${args.companyId},
        ${args.workDate},
        ${'PUBLISHED'},
        ${publishedAt},
        ${args.createdById},
        NOW(),
        NOW()
      )
    `;

    return { id: scheduleId };
  }
}

async function seedHrWorkforceDemo(
  companyId: string,
  createdById: string,
  employeeSelfRoleId: string,
  emailDomain: string,
) {
  console.log('\nSeeding HR workforce demo data…');

  const employeeTypeSequence: WorkforceEmployeeType[] = [
    'DRIVER', 'DRIVER', 'DRIVER', 'DRIVER', 'DRIVER', 'DRIVER',
    'OFFICE_STAFF', 'OFFICE_STAFF', 'OFFICE_STAFF', 'OFFICE_STAFF', 'OFFICE_STAFF', 'OFFICE_STAFF',
    'HYBRID_STAFF', 'HYBRID_STAFF', 'HYBRID_STAFF', 'HYBRID_STAFF', 'HYBRID_STAFF', 'HYBRID_STAFF',
    'LABOUR_WORKER', 'LABOUR_WORKER', 'LABOUR_WORKER', 'LABOUR_WORKER', 'LABOUR_WORKER', 'LABOUR_WORKER',
    'LABOUR_WORKER', 'LABOUR_WORKER', 'LABOUR_WORKER', 'LABOUR_WORKER', 'LABOUR_WORKER', 'LABOUR_WORKER',
  ];
  const firstNames = [
    'Ahmed', 'Ali', 'Hassan', 'Omar', 'Yousef', 'Khalid', 'Nasser', 'Saeed', 'Salman', 'Fahad',
    'Rahim', 'Karim', 'Imran', 'Bilal', 'Tariq', 'Javed', 'Rashid', 'Majid', 'Amir', 'Farhan',
    'Sameer', 'Hamza', 'Irfan', 'Shahid', 'Nawaz', 'Rehan', 'Anas', 'Waqar', 'Adnan', 'Sajid',
  ];
  const lastNames = [
    'Khan', 'Hussain', 'Rahman', 'Qureshi', 'Ansari', 'Iqbal', 'Shaikh', 'Mirza', 'Nadeem', 'Saleem',
  ];

  for (let i = 1; i <= 30; i++) {
    const f = firstNames[(i - 1) % firstNames.length];
    const l = lastNames[(i - 1) % lastNames.length];
    const fullName = `${f} ${l}`;
    const preferredName = f;
    const code = `EMP${String(i).padStart(3, '0')}`;
    const employeeType = employeeTypeSequence[i - 1] ?? 'LABOUR_WORKER';
    const designation =
      employeeType === 'DRIVER'
        ? 'Driver'
        : employeeType === 'OFFICE_STAFF'
          ? 'Office Staff'
          : employeeType === 'HYBRID_STAFF'
            ? 'Hybrid Staff'
            : i % 5 === 0
              ? 'Team Lead'
              : i % 2 === 0
                ? 'Skilled Worker'
                : 'Worker';
    const department =
      employeeType === 'DRIVER'
        ? 'Transport'
        : employeeType === 'OFFICE_STAFF'
          ? 'Administration'
          : employeeType === 'HYBRID_STAFF'
            ? 'Operations'
            : i % 3 === 0
              ? 'Lamination'
              : i % 3 === 1
                ? 'Production'
                : 'Site Ops';
    const expertises =
      employeeType === 'DRIVER'
        ? ['Driving']
        : employeeType === 'OFFICE_STAFF'
          ? ['Quality Inspection']
          : employeeType === 'HYBRID_STAFF'
            ? ['Installation', 'Quality Inspection']
            : i % 4 === 0
              ? ['Lamination', 'Assembly']
              : i % 4 === 1
                ? ['Moulding', 'Finishing']
                : i % 4 === 2
                  ? ['Gelcoat', 'Assembly']
                  : ['Installation', 'Scaffolding'];
    await prisma.employee.upsert({
      where: { companyId_employeeCode: { companyId, employeeCode: code } },
      update: {
        fullName,
        preferredName,
        department,
        designation,
        status: 'ACTIVE',
        profileExtension: buildWorkforceProfileExtension({
          employeeType,
          visaHolding: i % 7 === 0 ? 'SELF_OWN' : i % 11 === 0 ? 'NO_VISA' : 'COMPANY_PROVIDED',
          expertises,
        }) as Prisma.InputJsonValue,
      },
      create: {
        companyId,
        employeeCode: code,
        fullName,
        preferredName,
        email: `employee${i}@${emailDomain}`,
        phone: `+97150000${String(i).padStart(4, '0')}`,
        department,
        designation,
        employmentType: 'Full-time',
        hireDate: new Date(2024, (i % 12), ((i % 27) + 1)),
        status: 'ACTIVE',
        portalEnabled: i <= 8,
        nationality: i % 5 === 0 ? 'India' : i % 5 === 1 ? 'Pakistan' : i % 5 === 2 ? 'Bangladesh' : i % 5 === 3 ? 'Nepal' : 'UAE',
        profileExtension: buildWorkforceProfileExtension({
          employeeType,
          visaHolding: i % 7 === 0 ? 'SELF_OWN' : i % 11 === 0 ? 'NO_VISA' : 'COMPANY_PROVIDED',
          expertises,
        }) as Prisma.InputJsonValue,
      },
    });
  }
  console.log(`  • Employees upserted for ${emailDomain}`);

  const employees = await prisma.employee.findMany({
    where: { companyId, status: 'ACTIVE' },
    orderBy: { employeeCode: 'asc' },
    take: 30,
  });
  const drivers = employees.filter((employee) => {
    const workforce = (employee.profileExtension as Record<string, unknown> | null)?.workforce as Record<string, unknown> | undefined;
    return String(workforce?.employeeType ?? '').toUpperCase() === 'DRIVER';
  });
  const schedulableEmployees = employees.filter((employee) => {
    const workforce = (employee.profileExtension as Record<string, unknown> | null)?.workforce as Record<string, unknown> | undefined;
    const employeeType = String(workforce?.employeeType ?? '').toUpperCase();
    return employeeType === 'LABOUR_WORKER' || employeeType === 'HYBRID_STAFF';
  });
  if (!employees.length) {
    console.log('  ! Skipped HR workforce demo (no employees)');
    return;
  }

  await seedHrEmployeeRecords(companyId, employees, createdById);

  const jobs = await prisma.job.findMany({
    where: { companyId, status: 'ACTIVE' },
    orderBy: { jobNumber: 'asc' },
    take: 8,
  });
  if (!jobs.length) {
    console.log('  ! Skipped schedule/attendance demo (missing jobs)');
    return;
  }

  const portalEmployees = employees.filter((employee) => employee.portalEnabled).slice(0, 4);
  const employeePortalHash = await bcrypt.hash('Employee@1234', 12);
  for (const employee of portalEmployees) {
    const email = `me.${employee.employeeCode.toLowerCase()}@${emailDomain}`;
    await prisma.user.upsert({
      where: { email },
      update: {
        name: employee.preferredName || employee.fullName,
        password: employeePortalHash,
        isSuperAdmin: false,
        isActive: true,
        activeCompanyId: companyId,
        linkedEmployeeId: employee.id,
      },
      create: {
        name: employee.preferredName || employee.fullName,
        email,
        password: employeePortalHash,
        isSuperAdmin: false,
        isActive: true,
        activeCompanyId: companyId,
        linkedEmployeeId: employee.id,
        companyAccess: {
          create: {
            companyId,
            roleId: employeeSelfRoleId,
          },
        },
      },
    });
  }
  console.log(`  • Employee self-service users linked for ${emailDomain}`);

  // Create several published schedules (recent 6 days)
  for (let day = 0; day < 6; day++) {
    const workDate = new Date();
    workDate.setDate(workDate.getDate() - day);
    workDate.setHours(0, 0, 0, 0);

    const schedule = await upsertWorkScheduleCompat({
      companyId,
      workDate,
      notes:
        day % 2 === 0
          ? 'General notes: prioritize site safety briefing before deployment.'
          : 'General notes: align transport and factory dispatch before 8 AM.',
      createdById,
    });

    // Refresh assignment/attendance for deterministic seed
    await prisma.attendanceEntry.deleteMany({
      where: { companyId, workDate },
    });
    await prisma.workAssignment.deleteMany({
      where: { workScheduleId: schedule.id },
    });

    const groupSize = 6;
    const assignmentMap = new Map<string, { id: string; shiftStart: string | null; shiftEnd: string | null }>();

    for (let g = 0; g < 5; g++) {
      const start = g * groupSize;
      const teamMembers = schedulableEmployees.slice(start, start + groupSize);
      if (!teamMembers.length) continue;
      const dayDrivers = drivers.slice(g % Math.max(drivers.length, 1), (g % Math.max(drivers.length, 1)) + 2);
      const driver1 = dayDrivers[0] ?? null;
      const driver2 = dayDrivers[1] ?? null;

      const job = jobs[g % jobs.length];
      const isFactory = g % 2 === 1;
      const dutyStart = g % 2 === 0 ? '08:00' : '08:30';
      const dutyEnd = g % 2 === 0 ? '17:00' : '17:30';
      const brk = g % 2 === 0 ? '12:00 - 12:30' : '12:30 - 13:00';

      const assignment = await prisma.workAssignment.create({
        data: {
          companyId,
          workScheduleId: schedule.id,
          columnIndex: g + 1,
          label: `Team#${g + 1}`,
          locationType: isFactory ? 'FACTORY' : 'SITE_JOB',
          jobId: job.id,
          factoryCode: isFactory ? job.jobNumber : null,
          factoryLabel: isFactory ? 'Factory Line' : null,
          jobNumberSnapshot: job.jobNumber,
          teamLeaderEmployeeId: teamMembers[0]?.id ?? null,
          driver1EmployeeId: driver1?.id ?? null,
          driver2EmployeeId: driver2?.id ?? null,
          shiftStart: dutyStart,
          shiftEnd: dutyEnd,
          breakWindow: brk,
          targetQty: isFactory ? 120 + g * 15 : 8 + g * 2,
          unit: isFactory ? 'pcs' : 'jobs',
          remarks: isFactory ? 'Factory batch production' : 'Site deployment',
        },
      });

      await prisma.workAssignmentMember.createMany({
        data: teamMembers.map((emp, index) => ({
          companyId,
          workAssignmentId: assignment.id,
          employeeId: emp.id,
          role: index === 0 ? 'TEAM_LEADER' : 'WORKER',
          slot: index + 1,
        })),
      });
      for (const emp of teamMembers) {
        assignmentMap.set(emp.id, {
          id: assignment.id,
          shiftStart: assignment.shiftStart,
          shiftEnd: assignment.shiftEnd,
        });
      }
      if (driver1) {
        assignmentMap.set(driver1.id, {
          id: assignment.id,
          shiftStart: assignment.shiftStart,
          shiftEnd: assignment.shiftEnd,
        });
      }
      if (driver2) {
        assignmentMap.set(driver2.id, {
          id: assignment.id,
          shiftStart: assignment.shiftStart,
          shiftEnd: assignment.shiftEnd,
        });
      }

      if (driver1) {
        await prisma.driverRunLog.create({
          data: {
            companyId,
            workScheduleId: schedule.id,
            driverEmployeeId: driver1.id,
            routeText: isFactory ? `Trip 1 - Factory line support for ${job.jobNumber}` : `Trip 1 - Site team drop for ${job.jobNumber}`,
            sequence: g * 2,
          },
        });
      }
      if (driver2) {
        await prisma.driverRunLog.create({
          data: {
            companyId,
            workScheduleId: schedule.id,
            driverEmployeeId: driver2.id,
            routeText: isFactory ? `Trip 2 - Material shuttle for ${job.jobNumber}` : `Trip 2 - Recovery / standby for ${job.jobNumber}`,
            sequence: g * 2 + 1,
          },
        });
      }
    }

    const attendanceRows: Prisma.AttendanceEntryCreateManyInput[] = [];
    for (let i = 0; i < employees.length; i++) {
      const emp = employees[i];
      const employeeType = workforceTypeFromEmployee(emp.profileExtension);
      const basicHours = seedBasicHoursForType(employeeType);
      const assignment = assignmentMap.get(emp.id) ?? null;
      const absent = (i + day) % 11 === 0;
      const timing = SEED_EMPLOYEE_TYPE_SETTINGS[employeeType];
      const checkInTime = assignment?.shiftStart ?? timing.dutyStart;
      const checkOutTime = assignment?.shiftEnd ?? timing.dutyEnd;
      const checkIn = absent ? null : atTime(workDate, checkInTime);
      const checkOut = absent ? null : atTime(workDate, checkOutTime);
      attendanceRows.push({
        companyId,
        employeeId: emp.id,
        workDate,
        workAssignmentId: assignment?.id ?? null,
        checkInAt: checkIn,
        checkOutAt: checkOut,
        status: absent ? 'ABSENT' : 'PRESENT',
        basicHours,
        workflowStatus: 'APPROVED',
        source: assignment ? 'SCHEDULE_BOILERPLATE' : 'MANUAL',
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        overtimeMinutes: absent ? 0 : i % 9 === 0 ? 30 : 0,
        approvedById: createdById,
        approvedAt: new Date(),
      });
    }
    await prisma.attendanceEntry.createMany({ data: attendanceRows });
    console.log(`  • Schedule day ${day + 1}/6 — attendance for ${attendanceRows.length} employees (${emailDomain})`);
  }

  console.log('  ✓ 30 employees with visa periods, documents, compensation, and leave balances');
  console.log('    - 6 drivers · 6 office staff · 6 hybrid staff · 12 labour / worker');
  console.log('  ✓ 4 employee self-service logins linked to employees');
  console.log('  ✓ 6 published schedules with driver trip logs');
  console.log('  ✓ Attendance saved for all employee types (Present / Absent only; 8h office/hybrid, 9h driver/worker)');
}

async function seedCompanyHolidays(companyId: string) {
  const year = new Date().getFullYear();
  const holidays = [
    { date: `${year}-01-01`, name: "New Year's Day" },
    { date: `${year}-06-05`, name: 'Eid Al Adha (sample)' },
    { date: `${year}-06-06`, name: 'Eid Al Adha holiday (sample)' },
    { date: `${year}-12-02`, name: 'UAE National Day' },
    { date: `${year}-12-03`, name: 'UAE National Day holiday' },
  ];

  for (const holiday of holidays) {
    const holidayDate = new Date(`${holiday.date}T00:00:00.000Z`);
    await prisma.companyHoliday.upsert({
      where: { companyId_holidayDate: { companyId, holidayDate } },
      create: {
        companyId,
        holidayDate,
        name: holiday.name,
        isPaid: true,
      },
      update: {
        name: holiday.name,
        isPaid: true,
      },
    });
  }
}

async function seedHrEmployeeRecords(
  companyId: string,
  employees: Array<{ id: string; employeeCode: string; profileExtension: unknown }>,
  reviewerId: string
) {
  const { ensureDefaultPayTypes } = await import('../lib/hr/payroll/seedPayTypes');
  const { ensureDefaultAllowanceTypes } = await import('../lib/hr/payroll/seedAllowanceTypes');
  const { ensureLeaveTypesReady } = await import('../lib/hr/seedLeaveTypes');
  const { resolveLeaveRequestFields } = await import('../lib/hr/resolveLeaveTypeSelection');
  const { leaveDaysForRequest } = await import('../lib/hr/leaveBalance');
  const { syncApprovedLeaveToScheduleAbsences } = await import('../lib/hr/syncLeaveToAttendance');

  await ensureDefaultPayTypes(prisma, companyId);
  await ensureDefaultAllowanceTypes(prisma, companyId);
  await ensureLeaveTypesReady(prisma, companyId);
  await seedCompanyHolidays(companyId);

  const [docTypes, payTypes, sickLeaveType, annualLeaveType, paidLeaveType] = await Promise.all([
    prisma.employeeDocumentType.findMany({ where: { companyId, isActive: true } }),
    prisma.payType.findMany({ where: { companyId } }),
    prisma.leaveType.findFirst({ where: { companyId, code: 'SICK' }, select: { id: true, code: true, rules: true } }),
    prisma.leaveType.findFirst({ where: { companyId, code: 'ANNUAL' }, select: { id: true, code: true, rules: true } }),
    prisma.leaveType.findFirst({ where: { companyId, code: 'PAID' }, select: { id: true, code: true, rules: true } }),
  ]);

  const docTypeBySlug = new Map(docTypes.map((row) => [row.slug, row]));
  const payTypeByCode = new Map(payTypes.map((row) => [row.code, row]));
  const year = new Date().getFullYear();
  const visaStart = dateOnlyYmd(year - 1, 1, 1);
  const visaEnd = dateOnlyYmd(year + 1, 12, 31);

  for (let index = 0; index < employees.length; index++) {
    const employee = employees[index];
    const workforce = parseWorkforceProfile(employee.profileExtension);
    const employeeType = workforce.employeeType;
    let visaPeriodId: string | null = null;

    if (workforce.visaHolding !== 'NO_VISA') {
      const visa = await prisma.visaPeriod.create({
        data: {
          companyId,
          employeeId: employee.id,
          label: `${employee.employeeCode} — ${workforce.visaHolding === 'SELF_OWN' ? 'Own visa' : 'Company visa'}`,
          sponsorType: workforce.visaHolding === 'SELF_OWN' ? 'Self' : 'Company',
          visaType: 'Employment',
          startDate: visaStart,
          endDate: visaEnd,
          status: 'ACTIVE',
          notes: 'Seed demo visa period',
        },
      });
      visaPeriodId = visa.id;

      const passportType = docTypeBySlug.get('passport');
      const emiratesIdType = docTypeBySlug.get('emirates-id');
      const residenceVisaType = docTypeBySlug.get('residence-visa');
      const labourCardType = docTypeBySlug.get('labour-card');
      const insuranceType = docTypeBySlug.get('medical-insurance');
      const licenceType = docTypeBySlug.get('driving-licence');

      const docRows: Prisma.EmployeeDocumentCreateManyInput[] = [];
      if (passportType) {
        docRows.push({
          companyId,
          employeeId: employee.id,
          documentTypeId: passportType.id,
          documentNumber: `P${employee.employeeCode.replace(/\D/g, '')}`,
          issueDate: dateOnlyYmd(year - 5, 3, 15),
          expiryDate: dateOnlyYmd(year + 4, 3, 14),
          issuingAuthority: 'Home country',
        });
      }
      if (emiratesIdType) {
        docRows.push({
          companyId,
          employeeId: employee.id,
          documentTypeId: emiratesIdType.id,
          documentNumber: `784-${employee.employeeCode.replace(/\D/g, '').padStart(12, '0').slice(0, 12)}`,
          issueDate: visaStart,
          expiryDate: visaEnd,
          issuingAuthority: 'ICA',
        });
      }
      if (residenceVisaType) {
        docRows.push({
          companyId,
          employeeId: employee.id,
          visaPeriodId,
          documentTypeId: residenceVisaType.id,
          documentNumber: `RV-${employee.employeeCode}`,
          issueDate: visaStart,
          expiryDate: visaEnd,
          issuingAuthority: 'MOHRE',
        });
      }
      if (labourCardType) {
        docRows.push({
          companyId,
          employeeId: employee.id,
          visaPeriodId,
          documentTypeId: labourCardType.id,
          documentNumber: `LC-${employee.employeeCode}`,
          issueDate: visaStart,
          expiryDate: visaEnd,
          issuingAuthority: 'MOHRE',
        });
      }
      if (insuranceType) {
        docRows.push({
          companyId,
          employeeId: employee.id,
          documentTypeId: insuranceType.id,
          documentNumber: `INS-${employee.employeeCode}`,
          issueDate: visaStart,
          expiryDate: visaEnd,
          issuingAuthority: 'Daman',
        });
      }
      if (employeeType === 'DRIVER' && licenceType) {
        docRows.push({
          companyId,
          employeeId: employee.id,
          documentTypeId: licenceType.id,
          documentNumber: `DL-${employee.employeeCode}`,
          issueDate: dateOnlyYmd(year - 2, 6, 1),
          expiryDate: dateOnlyYmd(year + 2, 5, 30),
          issuingAuthority: 'RTA',
        });
      }
      if (docRows.length) {
        await prisma.employeeDocument.createMany({ data: docRows });
      }
    }

    const officePayType = payTypeByCode.get('OFFICE_CALENDAR_DEDUCT');
    const fixedPayType = payTypeByCode.get('FIXED_MONTHLY');
    const dailyPayType = payTypeByCode.get('DAILY_WAGE_9_10');
    if (employeeType === 'OFFICE_STAFF' && officePayType) {
      await prisma.employeeCompensation.create({
        data: {
          companyId,
          employeeId: employee.id,
          payTypeId: officePayType.id,
          visaPeriodId,
          monthlyBasic: 4200 + index * 75,
          effectiveFrom: dateOnlyYmd(2024, 1, 1),
        },
      });
    } else if (employeeType === 'HYBRID_STAFF' && fixedPayType) {
      await prisma.employeeCompensation.create({
        data: {
          companyId,
          employeeId: employee.id,
          payTypeId: fixedPayType.id,
          visaPeriodId,
          monthlyBasic: 3800 + index * 60,
          effectiveFrom: dateOnlyYmd(2024, 1, 1),
        },
      });
    } else if (dailyPayType) {
      await prisma.employeeCompensation.create({
        data: {
          companyId,
          employeeId: employee.id,
          payTypeId: dailyPayType.id,
          visaPeriodId,
          dailyRate: 95 + (index % 6) * 5,
          effectiveFrom: dateOnlyYmd(2024, 1, 1),
        },
      });
    }

    await prisma.leaveBalance.upsert({
      where: { companyId_employeeId_year: { companyId, employeeId: employee.id, year } },
      create: { companyId, employeeId: employee.id, year, entitlementDays: 30, usedDays: 0 },
      update: { entitlementDays: 30 },
    });
  }

  const pick = (code: string) => employees.find((row) => row.employeeCode === code);
  const pendingSickEmployee = pick('EMP008');
  const approvedAnnualEmployee = pick('EMP014');
  const pendingPaidEmployee = pick('EMP020');
  const approvedSickEmployee = pick('EMP026');

  if (pendingSickEmployee && sickLeaveType) {
    const sickFields = resolveLeaveRequestFields(sickLeaveType);
    const start = new Date();
    await prisma.leaveRequest.create({
      data: {
        companyId,
        employeeId: pendingSickEmployee.id,
        leaveType: sickFields.leaveType,
        leaveTypeId: sickFields.leaveTypeId,
        deductFromBalance: sickFields.deductFromBalance,
        startDate: start,
        endDate: start,
        status: 'PENDING',
        reason: 'Seed demo — pending sick leave',
      },
    });
  }

  if (approvedAnnualEmployee && annualLeaveType) {
    const annualFields = resolveLeaveRequestFields(annualLeaveType);
    const approvedStart = new Date();
    const approvedEnd = addUtcDays(approvedStart, 2);
    const approvedDays = leaveDaysForRequest(
      annualFields.leaveType,
      approvedStart,
      approvedEnd,
      annualFields.deductFromBalance
    );
    const approvedLeave = await prisma.leaveRequest.create({
      data: {
        companyId,
        employeeId: approvedAnnualEmployee.id,
        leaveType: annualFields.leaveType,
        leaveTypeId: annualFields.leaveTypeId,
        deductFromBalance: annualFields.deductFromBalance,
        startDate: approvedStart,
        endDate: approvedEnd,
        status: 'APPROVED',
        reason: 'Seed demo — approved annual leave',
        reviewedById: reviewerId,
        reviewedAt: new Date(),
        reviewNote: 'Approved in seed data',
      },
    });
    await syncApprovedLeaveToScheduleAbsences(prisma, approvedLeave.id);
    if (approvedDays > 0) {
      await prisma.leaveBalance.update({
        where: {
          companyId_employeeId_year: { companyId, employeeId: approvedAnnualEmployee.id, year },
        },
        data: { usedDays: approvedDays },
      });
    }
  }

  if (pendingPaidEmployee && paidLeaveType) {
    const paidFields = resolveLeaveRequestFields(paidLeaveType);
    const start = addUtcDays(new Date(), 7);
    const end = addUtcDays(start, 1);
    await prisma.leaveRequest.create({
      data: {
        companyId,
        employeeId: pendingPaidEmployee.id,
        leaveType: paidFields.leaveType,
        leaveTypeId: paidFields.leaveTypeId,
        deductFromBalance: paidFields.deductFromBalance,
        startDate: start,
        endDate: end,
        status: 'PENDING',
        reason: 'Seed demo — pending paid leave',
      },
    });
  }

  if (approvedSickEmployee && sickLeaveType) {
    const sickFields = resolveLeaveRequestFields(sickLeaveType);
    const start = addUtcDays(new Date(), -5);
    const end = addUtcDays(start, 1);
    const sickDays = leaveDaysForRequest(
      sickFields.leaveType,
      start,
      end,
      sickFields.deductFromBalance
    );
    await prisma.leaveRequest.create({
      data: {
        companyId,
        employeeId: approvedSickEmployee.id,
        leaveType: sickFields.leaveType,
        leaveTypeId: sickFields.leaveTypeId,
        deductFromBalance: sickFields.deductFromBalance,
        startDate: start,
        endDate: end,
        status: 'APPROVED',
        reason: 'Seed demo — approved sick leave',
        reviewedById: reviewerId,
        reviewedAt: new Date(),
        reviewNote: 'Approved in seed data',
      },
    });
    if (sickDays > 0) {
      await prisma.leaveBalance.update({
        where: {
          companyId_employeeId_year: { companyId, employeeId: approvedSickEmployee.id, year },
        },
        data: { usedDays: sickDays },
      });
    }
  }

  console.log(`  • Per-employee visa, documents, compensation, and leave seeded (${employees.length} employees)`);
}

/** Delete HR workforce data in FK-safe order (payroll → leave → schedule → employees). */
async function clearHrModuleData() {
  await prisma.payRunLine.deleteMany({});
  await prisma.payRun.deleteMany({});
  await prisma.employeeAllowance.deleteMany({});
  await prisma.employeeCompensation.deleteMany({});
  await prisma.leaveRequest.deleteMany({});
  await prisma.leaveBalance.deleteMany({});
  await prisma.attendanceEntry.deleteMany({});
  await prisma.workAssignmentMember.deleteMany({});
  await prisma.driverRunLog.deleteMany({});
  await prisma.scheduleAbsence.deleteMany({});
  await prisma.workAssignment.deleteMany({});
  await prisma.workSchedule.deleteMany({});
  await prisma.employeeDocument.deleteMany({});
  await prisma.employeeMobileAccessToken.deleteMany({});
  await prisma.visaPeriod.deleteMany({});
  await prisma.employeeAdvance.deleteMany({});
  // The accounts and their entries go with the company. Only the link to the employee has to go first.
  await prisma.ledgerAccount.updateMany({ where: { employeeId: { not: null } }, data: { employeeId: null, employeePurpose: null } });
  await prisma.employee.deleteMany({});
  await prisma.employeeDocumentType.deleteMany({});
  await prisma.employeeMetaOption.deleteMany({});
  await prisma.leaveType.deleteMany({});
  await prisma.companyHolidayPayType.deleteMany({});
  await prisma.companyHoliday.deleteMany({});
  await prisma.payType.deleteMany({});
  await prisma.allowanceType.deleteMany({});
}

async function seed() {
  console.log('🌱 Starting Prisma seed…\n');

  // ── Delete old data (clean slate) ────────────────────────────────────────────
  console.log('Clearing old data…');
  await prisma.user.updateMany({ data: { linkedEmployeeId: null } });
  await prisma.domainEvent.deleteMany({});
  await prisma.workflowApproval.deleteMany({});
  await prisma.stockBatch.updateMany({ data: { businessDocumentId: null } });
  await prisma.transaction.updateMany({ data: { businessDocumentId: null } });
  await prisma.businessDocument.deleteMany({});
  await prisma.materialAssemblyComponent.deleteMany({});
  await clearHrModuleData();
  await prisma.stockCountSessionRevision.deleteMany({});
  await prisma.stockCountSessionLine.deleteMany({});
  await prisma.stockCountSession.deleteMany({});
  await prisma.stockExceptionApproval.deleteMany({});
  await prisma.transactionBatch.deleteMany({});
  await prisma.transaction.deleteMany({});
  await prisma.deliveryNote.deleteMany({});
  await prisma.jobLpoValueHistory.deleteMany({});
  await prisma.integrationSyncLog.deleteMany({});
  await prisma.apiCredential.deleteMany({});
  await prisma.priceLog.deleteMany({});
  await prisma.materialLog.deleteMany({});
  await prisma.materialUom.updateMany({ data: { parentUomId: null } });
  await prisma.materialUom.deleteMany({});
  await prisma.stockBatch.deleteMany({});
  await prisma.materialWarehouseStock.deleteMany({});
  await prisma.jobItem.deleteMany({});
  await prisma.formulaLibraryVersion.deleteMany({});
  await prisma.formulaLibrary.deleteMany({});
  await prisma.job.deleteMany({});
  await prisma.supplier.deleteMany({});
  await prisma.customer.deleteMany({});
  await prisma.material.deleteMany({});
  await prisma.workforceExpertise.deleteMany({});
  await prisma.company.updateMany({ data: { stockFallbackWarehouseId: null } });
  await prisma.warehouse.deleteMany({});
  await prisma.category.deleteMany({});
  await prisma.unit.deleteMany({});
  await prisma.mediaAssetLink.deleteMany({});
  await prisma.mediaAsset.deleteMany({});
  await prisma.userCompanyAccess.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.role.deleteMany({});
  await prisma.company.deleteMany({});

  // ── Companies ───────────────────────────────────────────────────────────────
  console.log('\nCreating companies…');

  const amfgi = await prisma.company.create({
    data: {
      id: randomUUID(),
      name: 'Almuraqib Fiber Glass Industry LLC',
      slug: 'amfgi',
      externalCompanyId: 'SEED-AMFGI',
      jobSourceMode: 'HYBRID',
      warehouseMode: 'REQUIRED',
      onboardingStatus: 'OPERATIONAL',
      foundationChecklist: {
        profileReady: true,
        warehouseReady: true,
        operationalReady: true,
      } as Prisma.InputJsonValue,
      operationalSettings: DEFAULT_OPERATIONAL_SETTINGS,
      settingsVersion: 1,
      description: 'Fiberglass fabrication and moulding',
      address: 'P.O. Box 123456, Dubai, UAE\nJebel Ali Industrial Area 1\nDubai, United Arab Emirates',
      phone: '+971 4 885 1234',
      email: 'info@almuraqib.ae',
      isActive: true,
      jobCostingSettings: mergeStockControlSettingsIntoCompanySettings(
        { nonWorkingWeekdays: [0] },
        { negativeEvidenceQtyThreshold: 10, negativeDecisionNoteQtyThreshold: 25 }
      ) as Prisma.InputJsonValue,
      hrEmployeeTypeSettings: SEED_EMPLOYEE_TYPE_SETTINGS as unknown as Prisma.InputJsonValue,
      printTemplates: companySeedPrintTemplates as unknown as Prisma.InputJsonValue,
    }
  });

  const km = await prisma.company.create({
    data: {
      id: randomUUID(),
      name: 'K&M Industries',
      slug: 'km',
      externalCompanyId: 'SEED-KM',
      jobSourceMode: 'HYBRID',
      warehouseMode: 'REQUIRED',
      onboardingStatus: 'OPERATIONAL',
      foundationChecklist: {
        profileReady: true,
        warehouseReady: true,
        operationalReady: true,
      } as Prisma.InputJsonValue,
      operationalSettings: DEFAULT_OPERATIONAL_SETTINGS,
      settingsVersion: 1,
      description: 'Steel fabrication and structural work',
      address: 'P.O. Box 654321, Abu Dhabi, UAE\nIndustrial Zone 3\nAbu Dhabi, United Arab Emirates',
      phone: '+971 2 555 8888',
      email: 'info@kandm.ae',
      isActive: true,
      jobCostingSettings: mergeStockControlSettingsIntoCompanySettings(
        { nonWorkingWeekdays: [0] },
        { negativeEvidenceQtyThreshold: 10, negativeDecisionNoteQtyThreshold: 25 }
      ) as Prisma.InputJsonValue,
      hrEmployeeTypeSettings: SEED_EMPLOYEE_TYPE_SETTINGS as unknown as Prisma.InputJsonValue,
      printTemplates: companySeedPrintTemplates as unknown as Prisma.InputJsonValue,
    }
  });

  console.log(`  ✓ ${amfgi.name}`);
  console.log(`  ✓ ${km.name}`);

  await ensureDefaultEmployeeDocumentTypes(prisma, amfgi.id);
  await ensureDefaultEmployeeDocumentTypes(prisma, km.id);
  console.log('  ✓ Default HR document types (both companies)');

  // ── Roles ───────────────────────────────────────────────────────────────────
  console.log('\nCreating system roles…');
  const systemRoles = await ensureAllSystemRoles(prisma);
  const employeeSelfRole = systemRoles['employee-self'];

  for (const role of Object.values(systemRoles)) {
    console.log(`  ✓ ${role.name} (system)`);
  }

  console.log('\nCreating demo custom roles…');
  const managerRole = await seedDemoCustomRole('manager', 'Manager', 'manager');
  const skRole = await seedDemoCustomRole('store-keeper', 'Store Keeper', 'store_keeper');
  const hrRole = await seedDemoCustomRole('hr', 'HR', 'hr');
  const salesmanRole = await seedDemoCustomRole('salesman', 'Salesman', 'salesman');
  console.log(`  ✓ ${managerRole.name}`);
  console.log(`  ✓ ${skRole.name}`);
  console.log(`  ✓ ${hrRole.name}`);
  console.log(`  ✓ ${salesmanRole.name}`);

  // ── Users ───────────────────────────────────────────────────────────────────
  console.log('\nCreating users…');

  const adminHash = await bcrypt.hash('Admin@1234', 12);
  const admin = await prisma.user.create({
    data: {
      name: 'System Admin',
      email: 'admin@almuraqib.com',
      password: adminHash,
      isSuperAdmin: true,
      isActive: true,
      activeCompanyId: amfgi.id,
    },
  });
  console.log(`  ✓ Super Admin: ${admin.email}`);

  // AMFGI Manager
  const mgrHash = await bcrypt.hash('Manager@1234', 12);
  const mgr = await prisma.user.create({
    data: {
      name: 'AMFGI Manager',
      email: 'manager@amfgi.com',
      password: mgrHash,
      isSuperAdmin: false,
      isActive: true,
      activeCompanyId: amfgi.id,
      companyAccess: {
        create: {
          companyId: amfgi.id,
          roleId: managerRole.id,
        },
      },
    },
  });
  console.log(`  ✓ AMFGI Manager: ${mgr.email}`);

  const kmMgr = await prisma.user.create({
    data: {
      name: 'K&M Manager',
      email: 'manager@kandm.com',
      password: mgrHash,
      isSuperAdmin: false,
      isActive: true,
      activeCompanyId: km.id,
      companyAccess: {
        create: {
          companyId: km.id,
          roleId: managerRole.id,
        },
      },
    },
  });
  console.log(`  ✓ K&M Manager: ${kmMgr.email}`);

  // AMFGI Store Keeper
  const skHash = await bcrypt.hash('Store@1234', 12);
  const sk = await prisma.user.create({
    data: {
      name: 'AMFGI Store Keeper',
      email: 'storekeeper@amfgi.com',
      password: skHash,
      isSuperAdmin: false,
      isActive: true,
      activeCompanyId: amfgi.id,
      companyAccess: {
        create: {
          companyId: amfgi.id,
          roleId: skRole.id,
        },
      },
    },
  });
  console.log(`  ✓ Store Keeper: ${sk.email}`);

  // ── Seed company data ───────────────────────────────────────────────────────
  await seedCompanyData(
    amfgi.id,
    'AMFGI',
    [
      {
        name: 'Fiberglass Mat 300gsm',
        description: 'High-quality fiberglass reinforcement mat',
        unit: 'kg',
        category: 'Reinforcement',
        warehouse: 'Main Warehouse',
        stockType: 'Raw Material',
        externalItemName: 'FGB-MAT-300',
        currentStock: 500,
        unitCost: 6.75,
        reorderLevel: 100,
      },
      {
        name: 'Unsaturated Polyester Resin',
        description: 'General-purpose polyester resin for composites',
        unit: 'kg',
        category: 'Resin',
        warehouse: 'Main Warehouse',
        stockType: 'Raw Material',
        externalItemName: 'RES-UPE-STD',
        currentStock: 1000,
        unitCost: 9.15,
        reorderLevel: 200,
      },
      {
        name: 'MEKP Catalyst',
        description: 'Methyl ethyl ketone peroxide catalyst',
        unit: 'liter',
        category: 'Catalyst',
        warehouse: 'Chemical Store',
        stockType: 'Consumable',
        externalItemName: 'CAT-MEKP-01',
        currentStock: 50,
        unitCost: 25,
        reorderLevel: 20,
      },
      {
        name: 'Gelcoat White',
        description: 'White polyester gelcoat for finish coating',
        unit: 'kg',
        category: 'Coating',
        warehouse: 'Main Warehouse',
        stockType: 'Raw Material',
        externalItemName: 'GEL-WH-001',
        currentStock: 200,
        unitCost: 9,
        reorderLevel: 50,
      },
      {
        name: 'Acetone',
        description: 'Acetone solvent for cleaning (demo UOM: kg base, drum=190 kg, pallet=6 drums)',
        unit: 'kg',
        category: 'Solvent',
        warehouse: 'Chemical Store',
        stockType: 'Consumable',
        externalItemName: 'SOL-ACE-001',
        currentStock: 100,
        unitCost: 5.26,
        reorderLevel: 30,
      },
    ],
    [
      {
        name: 'Gulf Marine LLC',
        email: 'sales@gulfmarine.ae',
        trade_license_number: 'TL-784512',
        trade_license_authority: 'DED Dubai',
        trade_license_expiry: '2027-06-30',
        trn_number: 'TRN-100200300',
        trn_expiry: '2028-01-15',
        contacts: [
          {
            contact_name: 'Operations Desk',
            email: 'ops@gulfmarine.ae',
            phone: '+971 50 123 4567',
            sort_order: 0,
          },
        ],
      },
      {
        name: 'Abu Dhabi Ports',
        email: 'procurement@adports.ae',
        trade_license_number: 'TL-991122',
        trade_license_authority: 'ADGM',
        contacts: [
          {
            contact_name: 'Procurement',
            email: 'procurement@adports.ae',
            phone: '+971 2 500 0000',
            sort_order: 0,
          },
        ],
      },
    ],
    [
      {
        name: 'Gulf Chemical Supply',
        city: 'Dubai',
        trade_license_number: 'TL-CHEM-01',
        contacts: [
          { contact_name: 'Ali Ahmed', phone: '+971 4 555 6666', sort_order: 0 },
        ],
      },
      {
        name: 'Polymer Industries',
        city: 'Abu Dhabi',
        contacts: [
          { contact_name: 'Hassan Khan', phone: '+971 2 666 7777', sort_order: 0 },
        ],
      },
    ],
    [
      {
        jobNumber: 'JOB-2024-001',
        description: 'Fiberglass tank fabrication',
        site: 'Jebel Ali Port',
        address: 'Gate 4, Jebel Ali Free Zone South',
        projectName: 'Gulf Marine Tank Retrofit',
        projectDetails: 'Multi-phase fabrication; see variations for scope splits.',
        quotationNumber: 'QTN-SEED-AMFGI-001',
        lpoNumber: 'LPO-SEED-AMFGI-001',
        lpoValue: 485_000,
        contactPerson: 'Ahmed Al-Mazrouei',
        salesPerson: 'Omar Hassan',
        contacts: [
          {
            label: 'site',
            name: 'Ahmed Al-Mazrouei',
            number: '+971 50 111 2233',
            email: 'ahmed.site@example.com',
            designation: 'Site Supervisor',
          },
          {
            label: 'billing',
            name: 'Sara Khalil',
            email: 'billing@gulfmarine.ae',
            designation: 'Accounts',
          },
        ],
        variations: [
          { suffix: 'v1', description: 'Phase 1 - Foundation and base structure' },
          { suffix: 'v2', description: 'Phase 2 - Walls and reinforcement' },
          { suffix: 'v3', description: 'Phase 3 - Coating and finishing' },
        ],
      },
      {
        jobNumber: 'JOB-2024-002',
        description: 'Marine hull repair',
        site: 'Mina Rashid',
        quotationNumber: 'QTN-SEED-AMFGI-002',
        lpoNumber: 'LPO-SEED-AMFGI-002',
        lpoValue: 128_000,
        contactPerson: 'James Porter',
        salesPerson: 'Layla Ahmad',
        contacts: [
          {
            label: 'site',
            name: 'James Porter',
            number: '+971 55 000 1001',
            email: 'j.porter@example.com',
            designation: 'Vessel liaison',
          },
        ],
        variations: [
          { suffix: 'assessment', description: 'Initial damage assessment' },
          { suffix: 'repair', description: 'Repair and restoration work' },
        ],
      },
    ]
  );

  await seedCompanyData(
    km.id,
    'K&M',
    [
      {
        name: 'Steel Pipe 2"',
        description: 'Carbon steel pipe 2 inch diameter',
        unit: 'meter',
        category: 'Pipe',
        warehouse: 'Warehouse A',
        stockType: 'Raw Material',
        externalItemName: 'PIP-STL-2IN',
        currentStock: 200,
        unitCost: 45,
        reorderLevel: 50,
      },
      {
        name: 'Steel Plate 6mm',
        description: 'Mild steel plate 6mm thickness',
        unit: 'sheet',
        category: 'Plate',
        warehouse: 'Warehouse A',
        stockType: 'Raw Material',
        externalItemName: 'PL-STL-6MM',
        currentStock: 100,
        unitCost: 350,
        reorderLevel: 20,
      },
      {
        name: 'MS Angle 50x50',
        description: 'Mild steel angle bar 50x50mm',
        unit: 'meter',
        category: 'Structural',
        warehouse: 'Warehouse A',
        stockType: 'Raw Material',
        externalItemName: 'ANG-50-50',
        currentStock: 300,
        unitCost: 38,
        reorderLevel: 80,
      },
      {
        name: 'Welding Rods 3mm',
        description: '3mm welding electrodes for steel',
        unit: 'kg',
        category: 'Welding',
        warehouse: 'Warehouse B',
        stockType: 'Consumable',
        externalItemName: 'WELD-3MM',
        currentStock: 50,
        unitCost: 120,
        reorderLevel: 15,
      },
    ],
    [
      {
        name: 'Al Fardan Exchange',
        email: 'projects@alfardan.ae',
        trade_license_number: 'TL-FDX-4400',
        contacts: [
          { contact_name: 'Projects', email: 'projects@alfardan.ae', phone: '+971 4 222 5555', sort_order: 0 },
        ],
      },
    ],
    [
      {
        name: 'Emirates Steel',
        email: 'sales@emiratessteel.ae',
        city: 'Abu Dhabi',
        trade_license_number: 'TL-ES-2001',
        contacts: [
          {
            contact_name: 'Sales',
            email: 'sales@emiratessteel.ae',
            phone: '+971 2 555 1234',
            sort_order: 0,
          },
        ],
      },
      {
        name: 'Gulf Steel Trading',
        email: 'trade@gulfsteel.ae',
        city: 'Dubai',
        contacts: [
          {
            contact_name: 'Trading Desk',
            email: 'trade@gulfsteel.ae',
            phone: '+971 4 333 4444',
            sort_order: 0,
          },
        ],
      },
    ],
    [
      {
        jobNumber: 'JOB-2024-101',
        description: 'Steel structure fabrication',
        site: 'Business Bay',
        address: 'Bay Square, Building 12',
        projectName: 'Al Fardan canopy works',
        quotationNumber: 'QTN-SEED-KM-101',
        lpoNumber: 'LPO-SEED-KM-101',
        lpoValue: 310_000,
        contactPerson: 'Faisal Rahman',
        salesPerson: 'Nadia Saleh',
        contacts: [
          {
            label: 'site',
            name: 'Faisal Rahman',
            number: '+971 52 444 8899',
            email: 'f.rahman@example.com',
            designation: 'Project Engineer',
          },
          {
            label: 'PMC',
            name: 'Rita Dsouza',
            number: '+971 4 201 0000',
            designation: 'Clerk of works',
          },
        ],
        variations: [
          { suffix: 'stage1', description: 'Cutting and preparation' },
          { suffix: 'stage2', description: 'Welding and assembly' },
        ],
      },
    ]
  );

  // HR demo data for workforce module (both companies)
  await seedHrWorkforceDemo(amfgi.id, mgr.id, employeeSelfRole.id, 'amfgi.com');
  await seedHrWorkforceDemo(km.id, kmMgr.id, employeeSelfRole.id, 'kandm.com');
  await seedJobCostingDemo(amfgi.id);

  console.log('\n✅ Seed complete!');
  console.log('─────────────────────────────────────────────────────');
  console.log('Login credentials:');
  console.log('  Super Admin:   admin@almuraqib.com     / Admin@1234');
  console.log('  AMFGI Manager: manager@amfgi.com       / Manager@1234');
  console.log('  K&M Manager:   manager@kandm.com       / Manager@1234');
  console.log('  Store Keeper:  storekeeper@amfgi.com   / Store@1234');
  console.log('  Employee Demo: me.emp001@amfgi.com     / Employee@1234');
  console.log('─────────────────────────────────────────────────────');
  console.log('\n📋 New Features:');
  console.log('  ✓ Print Template Builder - Customize delivery note and work schedule layouts');
  console.log('  ✓ Company Profiles - Address, phone, email configured');
  console.log('  ✓ Print templates - Delivery note set plus 3 seeded schedule print formats per company');
  console.log('  ✓ Sample Delivery Notes - 3 DNs per company for testing');
  console.log('  ✓ Schedule printing - Landscape A4 work schedule formats ready for Print / Download');
  console.log('  ✓ Workforce employee types - Driver, Office Staff, Hybrid Staff, Labour / Worker');
  console.log('  ✓ Employee self-service - Linked portal users seeded for /me profile and attendance');
  console.log('  ✓ Schedule notes + driver trips - Ready for schedule page and print builder fields');
  console.log('  ✓ Manager Permissions - Full access to settings.manage');
  console.log('\n🚀 Next steps:');
  console.log('  1. Log in as AMFGI Manager');
  console.log('  2. Go to Settings → Print Template');
  console.log('  3. Review the seeded delivery note and work schedule formats');
  console.log('  4. Go to HR → Schedule or Dispatch to print with those templates');
  console.log('─────────────────────────────────────────────────────');

}

seed()
  .catch((err) => {
    console.error('❌ Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
