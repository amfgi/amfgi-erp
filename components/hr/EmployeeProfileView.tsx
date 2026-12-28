'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useBreadcrumbLabel } from '@/components/layout/BreadcrumbLabel';
import { useSession } from 'next-auth/react';
import { ExternalLink, Eye, Pencil, Trash2 } from 'lucide-react';
import FileInput from '@/components/ui/FileInput';
import { Button } from '@/components/ui/shadcn/button';
import Modal from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/Badge';
import MultiSelectDropdown from '@/components/ui/MultiSelectDropdown';
import { CatalogSearchSelect } from '@/components/hr/CatalogSearchSelect';
import { DocumentPortalSelfServiceFields } from '@/components/hr/DocumentPortalSelfServiceFields';
import EmployeeCompensationPanel from '@/components/hr/EmployeeCompensationPanel';
import EmployeeExtraFiles from '@/components/hr/EmployeeExtraFiles';
import { EmployeeRecords } from '@/components/hr/EmployeeRecords';
import EmployeeDeleteModal from '@/components/hr/EmployeeDeleteModal';
import { EmployeeMetaSelect } from '@/components/hr/EmployeeMetaSelect';
import { NationalitySearchSelect } from '@/components/hr/NationalitySearchSelect';
import { displayNationalityCountryName } from '@/lib/hr/countryNames';
import {
  EMPLOYMENT_STATUS_OPTIONS,
  GENDER_OPTIONS,
  visaHoldingOptions,
  workforceRoleTypeOptions,
} from '@/lib/hr/employeeFieldOptions';
import {
  WORKFORCE_EXPERTISE_OPTIONS,
  buildWorkforceProfileExtension,
  parseWorkforceProfile,
} from '@/lib/hr/workforceProfile';
import {
  canHrDocumentCreate,
  canHrDocumentDelete,
  canHrDocumentEdit,
  canHrDocumentView,
} from '@/lib/hr/documentPermissions';
import { canHrDocumentTypeView } from '@/lib/hr/documentTypePermissions';
import { readHrEmployeesDirectoryUrl } from '@/lib/hr/employeesDirectoryUrl';
import {
  canHrAccountAccessCreate,
  canHrAccountAccessDelete,
  canHrAccountAccessEdit,
  canHrAccountAccessView,
} from '@/lib/hr/accountAccessPermissions';
import {
  canHrCompensationAddPackage,
  canHrCompensationDelete,
  canHrCompensationEdit,
  canHrCompensationRecordChange,
  canHrCompensationView,
} from '@/lib/hr/compensationPermissions';
import {
  canHrVisaCreate,
  canHrVisaDelete,
  canHrVisaEdit,
  canHrVisaView,
} from '@/lib/hr/visaPermissions';
import {
  CUSTOM_EMPLOYEE_DOC_TYPE_VALUE,
  EMPLOYEE_DOC_OTHER_SLUG,
  employeeDocumentDisplayName,
  isEmployeeDocumentCustomTitle,
  readEmployeeDocumentCustomTitle,
} from '@/lib/hr/employeeDocumentDisplay';
import { tenureLabel } from '@/lib/hr/employeeTenure';
import { useGlobalContextMenu } from '@/providers/ContextMenuProvider';
import { cn } from '@/lib/utils';
import { formatDateTime } from '@/lib/utils/formatters';
import { driveStoredUrlToOpenUrl } from '@/lib/utils/googleDriveUrl';
import toast from 'react-hot-toast';

import { DateField } from '@/components/ui/DateField';
import { openOnDoubleClick, RowActions, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { ListTable } from '@/components/ui/ListTable';
type Tab = 'overview' | 'visa' | 'documents' | 'compensation' | 'access' | 'records';

interface CatalogDocType {
  id: string;
  name: string;
  slug: string;
  requiresVisaPeriod: boolean;
  requiresExpiry: boolean;
  defaultAlertDaysBeforeExpiry: number;
  sortOrder: number;
  isActive: boolean;
}

interface UserLink {
  id: string;
  email: string;
  name: string | null;
}

interface VisaRow {
  id: string;
  label: string;
  sponsorType: string | null;
  visaType: string | null;
  startDate: string;
  endDate: string;
  status: string;
  notes: string | null;
}

interface DocRow {
  id: string;
  documentNumber: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  issuingAuthority: string | null;
  notes: string | null;
  mediaUrl: string | null;
  portalViewEnabled: boolean;
  portalDownloadEnabled: boolean;
  customFields?: unknown;
  documentType: { id: string; name: string; slug: string };
  visaPeriod: { id: string; label: string } | null;
}

interface EmployeeRecord {
  id: string;
  companyId?: string;
  employeeCode: string;
  fullName: string;
  preferredName: string | null;
  email: string | null;
  phone: string | null;
  nationality: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  designation: string | null;
  department: string | null;
  employmentType: string | null;
  signatureGroup: string | null;
  hireDate: string | null;
  terminationDate: string | null;
  status: string;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  bloodGroup: string | null;
  photoUrl: string | null;
  portalEnabled: boolean;
  adminNotes?: string | null;
  profileExtension?: unknown;
  createdAt: string;
  updatedAt: string;
  visaPeriods: VisaRow[];
  documents: DocRow[];
  userLink: UserLink | null;
}

function toInputDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return String(iso).slice(0, 10);
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Avoid `res.json()` on empty or HTML error bodies (proxy/network quirks). */
async function readApiJson(res: Response): Promise<{ success?: boolean; error?: string; data?: unknown } | null> {
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as { success?: boolean; error?: string; data?: unknown };
  } catch {
    return null;
  }
}

function driveFileWebViewUrl(url: string | null | undefined): string | null {
  return driveStoredUrlToOpenUrl(url);
}

function openDocumentFile(url: string | null | undefined) {
  const href = driveFileWebViewUrl(url);
  if (href) window.open(href, '_blank', 'noopener,noreferrer');
}

function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.floor((target - startOfToday) / dayMs);
}

function validityLabel(days: number | null): string {
  if (days === null) return '-';
  if (days < 0) return `Expired ${Math.abs(days)}d ago`;
  if (days === 0) return 'Expires today';
  return `${days}d left`;
}

function validityToneClass(days: number | null): string {
  if (days === null) return 'text-slate-500';
  if (days < 0) return 'text-red-600 dark:text-red-400';
  if (days <= 30) return 'text-amber-700 dark:text-amber-300';
  return 'text-emerald-700 dark:text-emerald-300';
}

function confirmRemoveDocument(doc: DocRow): boolean {
  const name = employeeDocumentDisplayName(doc);
  if (!window.confirm(`Remove document "${name}"?`)) return false;
  return window.confirm('This cannot be undone. Permanently delete this document record?');
}

function buildOverviewDraftSignature(
  form: HTMLFormElement,
  expertises: string[],
  controlled: {
    designation: string;
    department: string;
    employmentType: string;
    signatureGroup: string;
    employeeType: string;
    visaHolding: string;
    status: string;
    nationality: string;
    gender: string;
  },
) {
  const read = (name: string) => String(form.elements.namedItem(name) && 'value' in (form.elements.namedItem(name) as Element) ? ((form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value ?? '') : '').trim();
  const snapshot = {
    fullName: read('fullName'),
    preferredName: read('preferredName'),
    employeeCode: read('employeeCode'),
    nationality: controlled.nationality.trim(),
    dateOfBirth: read('dateOfBirth'),
    gender: controlled.gender.trim(),
    email: read('email'),
    phone: read('phone'),
    designation: controlled.designation.trim(),
    department: controlled.department.trim(),
    employmentType: controlled.employmentType.trim(),
    signatureGroup: controlled.signatureGroup.trim(),
    employeeType: controlled.employeeType.trim(),
    visaHolding: controlled.visaHolding.trim(),
    hireDate: read('hireDate'),
    terminationDate: read('terminationDate'),
    status: controlled.status.trim(),
    emergencyContactName: read('emergencyContactName'),
    emergencyContactPhone: read('emergencyContactPhone'),
    bloodGroup: read('bloodGroup'),
    adminNotes: read('adminNotes'),
    expertises: [...expertises].sort(),
  };
  return JSON.stringify(snapshot);
}

function controlledOverviewFieldsFromEmp(emp: EmployeeRecord) {
  const workforce = parseWorkforceProfile(emp.profileExtension);
  return {
    designation: String(emp.designation ?? '').trim(),
    department: String(emp.department ?? '').trim(),
    employmentType: String(emp.employmentType ?? '').trim(),
    signatureGroup: String(emp.signatureGroup ?? '').trim(),
    employeeType: String(workforce.employeeType ?? '').trim(),
    visaHolding: String(workforce.visaHolding ?? '').trim(),
    status: String(emp.status ?? '').trim(),
    nationality: displayNationalityCountryName(emp.nationality).trim(),
    gender: String(emp.gender ?? '').trim(),
  };
}

function buildOverviewEmployeeSignature(emp: EmployeeRecord, expertises: string[]) {
  const snapshot = {
    fullName: String(emp.fullName ?? '').trim(),
    preferredName: String(emp.preferredName ?? '').trim(),
    employeeCode: String(emp.employeeCode ?? '').trim(),
    nationality: String(emp.nationality ?? '').trim(),
    dateOfBirth: toInputDate(emp.dateOfBirth),
    gender: String(emp.gender ?? '').trim(),
    email: String(emp.email ?? '').trim(),
    phone: String(emp.phone ?? '').trim(),
    designation: String(emp.designation ?? '').trim(),
    department: String(emp.department ?? '').trim(),
    employmentType: String(emp.employmentType ?? '').trim(),
    signatureGroup: String(emp.signatureGroup ?? '').trim(),
    employeeType: String(parseWorkforceProfile(emp.profileExtension).employeeType ?? '').trim(),
    visaHolding: String(parseWorkforceProfile(emp.profileExtension).visaHolding ?? '').trim(),
    hireDate: toInputDate(emp.hireDate),
    terminationDate: toInputDate(emp.terminationDate),
    status: String(emp.status ?? '').trim(),
    emergencyContactName: String(emp.emergencyContactName ?? '').trim(),
    emergencyContactPhone: String(emp.emergencyContactPhone ?? '').trim(),
    bloodGroup: String(emp.bloodGroup ?? '').trim(),
    adminNotes: String(emp.adminNotes ?? '').trim(),
    expertises: [...expertises].sort(),
  };
  return JSON.stringify(snapshot);
}

export function EmployeeProfileView({ employeeId }: { employeeId: string }) {
  const router = useRouter();
  const { data: session, update } = useSession();
  const { openMenu } = useGlobalContextMenu();
  const [emp, setEmp] = useState<EmployeeRecord | null>(null);
  useBreadcrumbLabel(emp?.fullName);
  const [catalogDocTypes, setCatalogDocTypes] = useState<CatalogDocType[]>([]);
  const [expertiseCatalog, setExpertiseCatalog] = useState<string[]>([]);
  const [selectedExpertises, setSelectedExpertises] = useState<string[]>([]);
  const [nationality, setNationality] = useState('');
  const [gender, setGender] = useState('');
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState('');
  const [employmentType, setEmploymentType] = useState('');
  const [signatureGroup, setSignatureGroup] = useState('');
  const [workforceRoleType, setWorkforceRoleType] = useState('LABOUR_WORKER');
  const [visaHolding, setVisaHolding] = useState('COMPANY_PROVIDED');
  const [employmentStatus, setEmploymentStatus] = useState('ACTIVE');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('overview');
  const [linkUserId, setLinkUserId] = useState('');
  const [showVisaForm, setShowVisaForm] = useState(false);
  const [editingVisa, setEditingVisa] = useState<VisaRow | null>(null);
  const [editingDoc, setEditingDoc] = useState<DocRow | null>(null);
  const [viewingDoc, setViewingDoc] = useState<DocRow | null>(null);
  const [showAddDocumentModal, setShowAddDocumentModal] = useState(false);
  const [addDocTypeSelection, setAddDocTypeSelection] = useState('');
  const [addPortalViewEnabled, setAddPortalViewEnabled] = useState(false);
  const [addPortalDownloadEnabled, setAddPortalDownloadEnabled] = useState(false);
  const [editPortalViewEnabled, setEditPortalViewEnabled] = useState(false);
  const [editPortalDownloadEnabled, setEditPortalDownloadEnabled] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [expandedVisaId, setExpandedVisaId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const overviewFormRef = useRef<HTMLFormElement>(null);
  const [overviewDirty, setOverviewDirty] = useState(false);
  const [overviewInitialSignature, setOverviewInitialSignature] = useState<string | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const isSA = session?.user?.isSuperAdmin ?? false;
  const perms = (session?.user?.permissions ?? []) as string[];
  const canView = isSA || perms.includes('hr.employee.view');
  const canEdit = isSA || perms.includes('hr.employee.edit');
  const canDelete = isSA || perms.includes('hr.employee.delete');
  const canPayroll = isSA || perms.includes('hr.payroll.compensation');
  const canAttendance = isSA || perms.includes('hr.attendance.view');
  const canLeave = isSA || perms.includes('hr.leave.view');
  const canCompensation = session?.user ? canHrCompensationView(session.user) : false;
  const canCompensationAdd = session?.user ? canHrCompensationAddPackage(session.user) : false;
  const canCompensationRecordChange = session?.user ? canHrCompensationRecordChange(session.user) : false;
  const canCompensationEditPackage = session?.user ? canHrCompensationEdit(session.user) : false;
  const canCompensationDelete = session?.user ? canHrCompensationDelete(session.user) : false;
  const canVisa = session?.user ? canHrVisaView(session.user) : false;
  const canVisaCreate = session?.user ? canHrVisaCreate(session.user) : false;
  const canVisaEdit = session?.user ? canHrVisaEdit(session.user) : false;
  const canVisaDelete = session?.user ? canHrVisaDelete(session.user) : false;
  const canVisaShowActions = canVisaEdit || canVisaDelete;
  const canAccountAccess = session?.user ? canHrAccountAccessView(session.user) : false;
  const canAccountAccessCreate = session?.user ? canHrAccountAccessCreate(session.user) : false;
  const canAccountAccessEdit = session?.user ? canHrAccountAccessEdit(session.user) : false;
  const canAccountAccessDelete = session?.user ? canHrAccountAccessDelete(session.user) : false;
  const canDocCreate = session?.user ? canHrDocumentCreate(session.user) : false;
  const canDocEdit = session?.user ? canHrDocumentEdit(session.user) : false;
  const canDocDelete = session?.user ? canHrDocumentDelete(session.user) : false;
  const canDocView = session?.user ? canHrDocumentView(session.user) : false;
  const canCatalogTypes = session?.user ? canHrDocumentTypeView(session.user) : false;
  const isBusy = busyKey !== null;

  const catalogDocTypesForSelect = useMemo(
    () => catalogDocTypes.filter((t) => t.slug !== EMPLOYEE_DOC_OTHER_SLUG),
    [catalogDocTypes]
  );
  const otherDocType = useMemo(
    () => catalogDocTypes.find((t) => t.slug === EMPLOYEE_DOC_OTHER_SLUG) ?? null,
    [catalogDocTypes]
  );
  const canAddDocuments = catalogDocTypesForSelect.length > 0 || otherDocType !== null;

  const resolveDocumentFormPayload = (fd: FormData) => {
    const typeSelection = String(fd.get('documentTypeId') ?? '');
    const isCustom = typeSelection === CUSTOM_EMPLOYEE_DOC_TYPE_VALUE;
    const customTitle = isCustom ? String(fd.get('customTitle') ?? '').trim() : null;

    if (isCustom) {
      if (!customTitle) return { error: 'Enter a document title for custom documents' as const };
      if (!otherDocType) return { error: 'Custom documents are not available yet. Contact HR settings.' as const };
    }

    const documentTypeId = isCustom ? otherDocType!.id : typeSelection;
    if (!documentTypeId) return { error: 'Select a document type' as const };

    return {
      documentTypeId,
      customTitle: isCustom ? customTitle : null,
    };
  };

  useEffect(() => {
    if (!editingDoc) return;
    setEditPortalViewEnabled(editingDoc.portalViewEnabled);
    setEditPortalDownloadEnabled(editingDoc.portalDownloadEnabled);
  }, [editingDoc]);

  const load = useCallback(async (): Promise<EmployeeRecord | null> => {
    const res = await fetch(`/api/hr/employees/${employeeId}`, { cache: 'no-store' });
    const json = await res.json();
    if (res.ok && json?.success) {
      const employee = json.data as EmployeeRecord;
      setEmp(employee);
      return employee;
    }
    setEmp(null);
    return null;
  }, [employeeId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!canView) {
        if (!cancelled) setLoading(false);
        return;
      }
      const employee = await load();
      const employeeCompanyId = String(employee?.companyId ?? '').trim();
      const catalogParams = employeeCompanyId
        ? `?companyId=${encodeURIComponent(employeeCompanyId)}`
        : '';
      const tr = await fetch(`/api/hr/document-types${catalogParams}`, { cache: 'no-store' });
      const tj = await tr.json();
      if (!cancelled && tr.ok && tj?.success) setCatalogDocTypes(tj.data as CatalogDocType[]);
      const er = await fetch(`/api/hr/expertises${catalogParams}`, { cache: 'no-store' });
      const ej = await er.json();
      if (!cancelled && er.ok && ej?.success) {
        setExpertiseCatalog((ej.data as Array<{ name: string }>).map((x) => x.name));
      } else if (!cancelled) {
        setExpertiseCatalog([...WORKFORCE_EXPERTISE_OPTIONS]);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [canView, load]);

  const patchEmployee = async (
    payload: Record<string, unknown>,
    opts?: { successMessage?: string; updateLocal?: boolean }
  ) => {
    const res = await fetch(`/api/hr/employees/${employeeId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await readApiJson(res);
    if (!json) {
      toast.error(`Update failed (${res.status}): no response body`);
      return false;
    }
    if (!res.ok || !json.success) {
      toast.error(json.error ?? 'Update failed');
      return false;
    }
    toast.success(opts?.successMessage ?? 'Saved');
    if (opts?.updateLocal && json.data) {
      setEmp(json.data as EmployeeRecord);
    } else {
      await load();
    }
    return true;
  };

  const onSaveOverview = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canEdit || isBusy) return;
    setBusyKey('overview');
    const form = e.currentTarget;
    const fd = new FormData(form);
    const raw = Object.fromEntries(fd.entries()) as Record<string, string>;
    const nullableDates = ['dateOfBirth', 'hireDate', 'terminationDate'] as const;
    const emptyToNull = [
      'email',
      'phone',
      'preferredName',
      'nationality',
      'gender',
      'designation',
      'department',
      'employmentType',
      'signatureGroup',
      'emergencyContactName',
      'emergencyContactPhone',
      'bloodGroup',
      'adminNotes',
    ] as const;
    const body: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (nullableDates.includes(k as (typeof nullableDates)[number])) {
        body[k] = v === '' ? null : v;
        continue;
      }
      if (emptyToNull.includes(k as (typeof emptyToNull)[number]) && v === '') {
        body[k] = null;
        continue;
      }
      body[k] = v;
    }
    const employeeType = String(fd.get('employeeType') ?? '').trim();
    const visaHolding = String(fd.get('visaHolding') ?? '').trim();
    const expertises = selectedExpertises;
    body.profileExtension = buildWorkforceProfileExtension({
      employeeType:
        (employeeType as 'OFFICE_STAFF' | 'HYBRID_STAFF' | 'DRIVER' | 'LABOUR_WORKER') || 'LABOUR_WORKER',
      visaHolding: (visaHolding as 'COMPANY_PROVIDED' | 'SELF_OWN' | 'NO_VISA') || 'COMPANY_PROVIDED',
      expertises,
    });
    const saved = await patchEmployee(body, { updateLocal: true });
    if (saved) {
      setOverviewDirty(false);
    }
    setBusyKey(null);
  };

  const submitVisa = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isBusy) return;
    if (editingVisa ? !canVisaEdit : !canVisaCreate) return;
    setBusyKey(editingVisa ? 'visa-update' : 'visa-create');
    const form = e.currentTarget;
    const fd = new FormData(form);
    const payload = {
      label: String(fd.get('label') ?? '').trim(),
      sponsorType: fd.get('sponsorType') || null,
      visaType: fd.get('visaType') || null,
      startDate: String(fd.get('startDate')),
      endDate: String(fd.get('endDate')),
      status: fd.get('status') || 'DRAFT',
      notes: fd.get('notes') || null,
    };
    const url = editingVisa
      ? `/api/hr/visa-periods/${editingVisa.id}`
      : `/api/hr/employees/${employeeId}/visa-periods`;
    const res = await fetch(url, {
      method: editingVisa ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok || !json?.success) toast.error(json?.error ?? 'Visa save failed');
    else {
      toast.success(editingVisa ? 'Visa period updated' : 'Visa period added');
      setShowVisaForm(false);
      setEditingVisa(null);
      form.reset();
      await load();
    }
    setBusyKey(null);
  };

  const editVisa = (visa: VisaRow) => {
    setEditingVisa(visa);
    setShowVisaForm(false);
  };

  const deleteVisa = async (vid: string) => {
    if (!canVisaDelete || isBusy || !window.confirm('Delete this visa period? Linked documents will keep but lose the visa link.')) return;
    setBusyKey(`visa-delete-${vid}`);
    const res = await fetch(`/api/hr/visa-periods/${vid}`, { method: 'DELETE' });
    const json = await res.json();
    if (!res.ok || !json?.success) toast.error(json?.error ?? 'Delete failed');
    else {
      toast.success('Deleted');
      await load();
    }
    setBusyKey(null);
  };

  const addDocument = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canDocCreate || isBusy) return;
    setBusyKey('document-create');
    const form = e.currentTarget;
    const fd = new FormData(form);
    const resolved = resolveDocumentFormPayload(fd);
    if ('error' in resolved) {
      toast.error(resolved.error ?? 'Invalid document form');
      setBusyKey(null);
      return;
    }
    const fileEl = form.elements.namedItem('documentFile') as HTMLInputElement | null;
    const file = fileEl?.files?.[0] ?? null;
    const visaPeriodId = fd.get('visaPeriodId');
    const hasVisaPeriods = (emp?.visaPeriods?.length ?? 0) > 0;
    const selectedVisaPeriodId = visaPeriodId && String(visaPeriodId) !== '' ? String(visaPeriodId) : null;
    if (selectedVisaPeriodId && !hasVisaPeriods) {
      toast.error('No visa periods available to link');
      setBusyKey(null);
      return;
    }

    const res = await fetch(`/api/hr/employees/${employeeId}/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentTypeId: resolved.documentTypeId,
        customTitle: resolved.customTitle,
        visaPeriodId: selectedVisaPeriodId,
        documentNumber: fd.get('documentNumber') || null,
        issueDate: fd.get('issueDate') || null,
        expiryDate: fd.get('expiryDate') || null,
        issuingAuthority: fd.get('issuingAuthority') || null,
        notes: fd.get('notes') || null,
        portalViewEnabled: addPortalViewEnabled,
        portalDownloadEnabled: addPortalDownloadEnabled,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json?.success) toast.error(json?.error ?? 'Failed');
    else {
      const newId = json.data?.id as string | undefined;
      if (file && newId) {
        const ufd = new FormData();
        ufd.append('file', file);
        const ur = await fetch(`/api/hr/documents/${newId}/upload-file`, { method: 'POST', body: ufd });
        const uj = await ur.json();
        if (!ur.ok || !uj?.success) toast.error(uj?.error ?? 'Document saved but file upload failed');
        else toast.success('Document added with file');
      } else toast.success('Document added');
      await load();
      form.reset();
      setAddDocTypeSelection('');
      setAddPortalViewEnabled(false);
      setAddPortalDownloadEnabled(false);
      setShowAddDocumentModal(false);
    }
    setBusyKey(null);
  };

  const saveEditedDocument = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canDocEdit || !editingDoc || isBusy) return;
    setBusyKey('document-update');
    const form = e.currentTarget;
    const fd = new FormData(form);
    const resolved = resolveDocumentFormPayload(fd);
    if ('error' in resolved) {
      toast.error(resolved.error ?? 'Invalid document form');
      setBusyKey(null);
      return;
    }
    const visaPeriodId = fd.get('visaPeriodId');
    const res = await fetch(`/api/hr/documents/${editingDoc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentTypeId: resolved.documentTypeId,
        customTitle: resolved.customTitle,
        visaPeriodId: visaPeriodId && String(visaPeriodId) !== '' ? String(visaPeriodId) : null,
        documentNumber: fd.get('documentNumber') || null,
        issueDate: fd.get('issueDate') || null,
        expiryDate: fd.get('expiryDate') || null,
        issuingAuthority: fd.get('issuingAuthority') || null,
        notes: fd.get('notes') || null,
        portalViewEnabled: editPortalViewEnabled,
        portalDownloadEnabled: editPortalDownloadEnabled,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json?.success) toast.error(json?.error ?? 'Update failed');
    else {
      const fileEl = form.elements.namedItem('documentEditFile') as HTMLInputElement | null;
      const file = fileEl?.files?.[0] ?? null;
      if (file) {
        const ufd = new FormData();
        ufd.append('file', file);
        const ur = await fetch(`/api/hr/documents/${editingDoc.id}/upload-file`, { method: 'POST', body: ufd });
        const uj = await ur.json();
        if (!ur.ok || !uj?.success) toast.error(uj?.error ?? 'Saved metadata but file upload failed');
        else toast.success('Document updated with new file');
      } else toast.success('Document updated');
      form.reset();
      setEditingDoc(null);
      await load();
    }
    setBusyKey(null);
  };

  const uploadPhotoFromInput = async () => {
    const input = photoInputRef.current;
    const file = input?.files?.[0];
    if (!file || !canEdit) return;
    setPhotoUploading(true);
    try {
      const ufd = new FormData();
      ufd.append('file', file);
      const res = await fetch(`/api/hr/employees/${employeeId}/upload-photo`, { method: 'POST', body: ufd });
      const json = await res.json();
      if (!res.ok || !json?.success) toast.error(json?.error ?? 'Photo upload failed');
      else {
        toast.success('Photo uploaded');
        if (input) input.value = '';
        await load();
      }
    } finally {
      setPhotoUploading(false);
    }
  };

  const removeProfilePhoto = async () => {
    if (!canEdit || photoUploading || isBusy) return;
    setPhotoUploading(true);
    try {
      const ok = await patchEmployee({ photoUrl: null }, { successMessage: 'Profile photo removed' });
      if (!ok) return;
    } finally {
      setPhotoUploading(false);
    }
  };

  const openPhotoContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canEdit) return;
    e.preventDefault();
    openMenu(e.clientX, e.clientY, [
      {
        label: photoUploading ? 'Uploading...' : 'Upload photo',
        action: () => {
          if (!photoUploading && !isBusy) photoInputRef.current?.click();
        },
      },
      {
        label: 'Remove photo',
        danger: true,
        action: () => {
          if (!photoUploading && !isBusy && emp?.photoUrl) void removeProfilePhoto();
        },
      },
    ]);
  };

  const provisionLogin = async () => {
    if (!canAccountAccessCreate || isBusy) return;
    setBusyKey('provision-login');
    await patchEmployee(
      { provisionNow: true },
      { successMessage: 'Login account created or linked; portal enabled' },
    );
    await update({});
    setBusyKey(null);
  };

  const deleteDocument = async (doc: DocRow) => {
    if (!canDocDelete || isBusy) return;
    if (!confirmRemoveDocument(doc)) return;
    setBusyKey(`document-delete-${doc.id}`);
    const res = await fetch(`/api/hr/documents/${doc.id}`, { method: 'DELETE' });
    const json = await res.json();
    if (!res.ok || !json?.success) toast.error(json?.error ?? 'Delete failed');
    else {
      toast.success('Document removed');
      setViewingDoc((current) => (current?.id === doc.id ? null : current));
      await load();
    }
    setBusyKey(null);
  };

  const linkPortal = async () => {
    if (!canAccountAccessCreate || !linkUserId.trim() || isBusy) return;
    setBusyKey('portal-link');
    const res = await fetch(`/api/hr/employees/${employeeId}/portal-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: linkUserId.trim() }),
    });
    const json = await res.json();
    if (!res.ok || !json?.success) toast.error(json?.error ?? 'Link failed');
    else {
      toast.success('Portal linked');
      setLinkUserId('');
      await load();
      await update({});
    }
    setBusyKey(null);
  };

  const unlinkPortal = async () => {
    if (!canAccountAccessDelete || isBusy) return;
    setBusyKey('portal-unlink');
    const res = await fetch(`/api/hr/employees/${employeeId}/portal-link`, { method: 'DELETE' });
    const json = await res.json();
    if (!res.ok || !json?.success) toast.error(json?.error ?? 'Unlink failed');
    else {
      toast.success('Portal unlinked');
      await load();
      await update({});
    }
    setBusyKey(null);
  };

  const syncOverviewDirty = useCallback(
    (
      nextExpertises?: string[],
      controlledOverrides?: Partial<ReturnType<typeof controlledOverviewFieldsFromEmp>>,
    ) => {
      if (!overviewFormRef.current) return;
      const baseline =
        overviewInitialSignature ??
        (emp ? buildOverviewEmployeeSignature(emp, parseWorkforceProfile(emp.profileExtension).expertises) : null);
      if (baseline === null) return;
      const controlled = {
        designation,
        department,
        employmentType,
        signatureGroup,
        employeeType: workforceRoleType,
        visaHolding,
        status: employmentStatus,
        nationality,
        gender,
        ...controlledOverrides,
      };
      const signature = buildOverviewDraftSignature(
        overviewFormRef.current,
        nextExpertises ?? selectedExpertises,
        controlled,
      );
      setOverviewDirty(signature !== baseline);
    },
    [
      emp,
      overviewInitialSignature,
      selectedExpertises,
      designation,
      department,
      employmentType,
      signatureGroup,
      workforceRoleType,
      visaHolding,
      employmentStatus,
      nationality,
      gender,
    ],
  );

  const confirmOverviewLeave = useCallback(() => {
    if (!overviewDirty) return true;
    return window.confirm('You have unsaved changes on this employee profile. Leave without saving?');
  }, [overviewDirty]);

  const resetOverviewFromEmployee = useCallback((record: EmployeeRecord) => {
    const nextExpertises = parseWorkforceProfile(record.profileExtension).expertises;
    setSelectedExpertises(nextExpertises);
    setNationality(displayNationalityCountryName(record.nationality));
    setGender(record.gender ?? '');
    setDesignation(record.designation ?? '');
    setDepartment(record.department ?? '');
    setEmploymentType(record.employmentType ?? '');
    setSignatureGroup(record.signatureGroup ?? '');
    const workforce = parseWorkforceProfile(record.profileExtension);
    setWorkforceRoleType(workforce.employeeType);
    setVisaHolding(workforce.visaHolding);
    setEmploymentStatus(record.status);
    setOverviewInitialSignature(buildOverviewEmployeeSignature(record, nextExpertises));
    setOverviewDirty(false);
  }, []);

  const clearTransientTabState = useCallback(() => {
    setShowVisaForm(false);
    setEditingVisa(null);
    setEditingDoc(null);
    setViewingDoc(null);
    setShowAddDocumentModal(false);
    setAddDocTypeSelection('');
    setAddPortalViewEnabled(false);
    setAddPortalDownloadEnabled(false);
    setEditPortalViewEnabled(false);
    setEditPortalDownloadEnabled(false);
    setExpandedVisaId(null);
    setLinkUserId('');
  }, []);

  const handleTabChange = useCallback(
    (nextTab: Tab) => {
      if (nextTab === tab) return;
      clearTransientTabState();
      setTab(nextTab);
    },
    [tab, clearTransientTabState],
  );

  useEffect(() => {
    if (!emp) return;
    resetOverviewFromEmployee(emp);
    const frame = requestAnimationFrame(() => {
      if (!overviewFormRef.current) return;
      const nextExpertises = parseWorkforceProfile(emp.profileExtension).expertises;
      const signature = buildOverviewDraftSignature(
        overviewFormRef.current,
        nextExpertises,
        controlledOverviewFieldsFromEmp(emp),
      );
      setOverviewInitialSignature(signature);
      setOverviewDirty(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [emp, resetOverviewFromEmployee]);

  useEffect(() => {
    if (tab !== 'overview' || !emp || overviewInitialSignature !== null) return;
    const nextExpertises = parseWorkforceProfile(emp.profileExtension).expertises;
    setOverviewInitialSignature(buildOverviewEmployeeSignature(emp, nextExpertises));
    setOverviewDirty(false);
    const frame = requestAnimationFrame(() => {
      if (!overviewFormRef.current) return;
      const signature = buildOverviewDraftSignature(
        overviewFormRef.current,
        nextExpertises,
        controlledOverviewFieldsFromEmp(emp),
      );
      setOverviewInitialSignature(signature);
      setOverviewDirty(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [emp, overviewInitialSignature, tab]);

  useEffect(() => {
    if (!overviewDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [overviewDirty]);

  useEffect(() => {
    if (!overviewDirty) return;

    const onDocumentClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      if (!confirmOverviewLeave()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const onPopState = () => {
      if (!confirmOverviewLeave()) {
        window.history.pushState(null, '', window.location.href);
      }
    };

    window.history.pushState(null, '', window.location.href);
    document.addEventListener('click', onDocumentClick, true);
    window.addEventListener('popstate', onPopState);

    return () => {
      document.removeEventListener('click', onDocumentClick, true);
      window.removeEventListener('popstate', onPopState);
    };
  }, [confirmOverviewLeave, overviewDirty]);

  const workforceRoleOptions = useMemo(() => workforceRoleTypeOptions(), []);
  const visaHoldingOptionList = useMemo(() => visaHoldingOptions(), []);

  if (!canView) {
    return (
      <div className="rounded-2xl border border-(--border-strong) bg-(--surface-panel-soft) p-8 text-center text-(--foreground-muted) shadow-sm">
        You do not have permission to view this employee profile.
      </div>
    );
  }
  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-(--foreground-muted)">
        <div className="flex items-center gap-3">
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-500/30 border-t-emerald-400" />
          Loading profile...
        </div>
      </div>
    );
  }
  if (!emp) {
    return (
      <div className="rounded-2xl border border-(--border-strong) bg-(--surface-panel-soft) p-8 text-center text-(--foreground-muted) shadow-sm">
        Employee not found.
      </div>
    );
  }

  const tenure = tenureLabel(emp.hireDate, {
    terminationDate: emp.terminationDate,
    status: emp.status,
  });
  const photoUrl = emp.photoUrl?.trim() || null;
  const tabs: { id: Tab; label: string; hint: string }[] = [
    { id: 'overview', label: 'Overview', hint: 'Identity, employment, emergency' },
    ...(canVisa
      ? [{ id: 'visa' as const, label: 'Visa & Contract', hint: 'Visa periods and contract windows' }]
      : []),
    { id: 'documents', label: 'Documents', hint: 'Files, scans, and expiry tracking' },
    ...(canCompensation
      ? [{ id: 'compensation' as const, label: 'Compensation', hint: 'Pay type and salary rates' }]
      : []),
    ...(canAccountAccess
      ? [{ id: 'access' as const, label: 'Account access', hint: 'Portal login & Google sign-in' }]
      : []),
    { id: 'records', label: 'Records', hint: 'Warnings and advances' },
  ];

  const fieldClass =
    'mt-1 w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-white shadow-inner placeholder:text-slate-600 focus:border-emerald-500/40 focus:outline-none focus:ring-1 focus:ring-emerald-500/30 disabled:opacity-50';
  const labelClass = 'text-xs font-medium uppercase tracking-wider text-slate-500';
  const sectionClass = 'rounded-xl border border-white/10 bg-slate-900/35 p-4 shadow-sm';
  const sectionGrid = 'mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3';
  const searchInputClass =
    'mt-1 rounded-lg border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500/40 focus:ring-emerald-500/30';

  return (
    <div className="pb-12">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={() => void uploadPhotoFromInput()}
      />
      <div className="mb-6">
        <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-linear-to-br from-slate-900 via-slate-900 to-emerald-950/40 shadow-sm">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23ffffff' fill-opacity='1'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`,
          }}
        />
        <div className="relative flex flex-col gap-6 p-6 sm:flex-row sm:items-end sm:justify-between sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <div
              data-context-menu
              onContextMenu={openPhotoContextMenu}
              title={canEdit ? 'Right-click for photo options' : undefined}
              className="relative flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-linear-to-br from-emerald-600/30 to-slate-800 text-2xl font-semibold tracking-tight text-white ring-1 ring-white/10"
            >
              {photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photoUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
              ) : (
                <span className="relative z-10">{initials(emp.fullName)}</span>
              )}
              {photoUploading && (
                <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55">
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">{emp.fullName}</h1>
                <StatusBadge status={emp.status} />
                {emp.portalEnabled && (
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/25">
                    Portal enabled
                  </span>
                )}
              </div>
              {emp.preferredName && <p className="text-sm text-slate-400">Goes by &ldquo;{emp.preferredName}&rdquo;</p>}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-400">
                <span className="font-mono text-emerald-200/90">{emp.employeeCode}</span>
                {emp.designation && <span>{emp.designation}</span>}
                {emp.department && <span className="text-slate-500">/ {emp.department}</span>}
              </div>
              {tenure && <p className="text-xs text-slate-500">{tenure}</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 lg:justify-end">
            <Button
              type="button"
              variant="secondary"
              data-nav-href={`/hr/employees/history${emp.companyId ? `?companyId=${encodeURIComponent(emp.companyId)}` : ''}`}
              onClick={() => {
                const company = emp.companyId ? `?companyId=${encodeURIComponent(emp.companyId)}` : '';
                sessionStorage.setItem('hr-history-open-employee', `${employeeId}\n${Date.now()}`);
                router.push(`/hr/employees/history${company}`);
              }}
            >
              History & Report
            </Button>
            {canPayroll ? (
              <Button
                type="button"
                variant="secondary"
                data-nav-href={`/hr/payroll/preview?employeeId=${encodeURIComponent(employeeId)}`}
                onClick={() => {
                  if (!confirmOverviewLeave()) return;
                  router.push(`/hr/payroll/preview?employeeId=${encodeURIComponent(employeeId)}`);
                }}
              >
                Payroll Preview
              </Button>
            ) : null}
            {canLeave ? (
              <Button
                type="button"
                variant="secondary"
                data-nav-href={`/hr/leave/balances?employeeId=${encodeURIComponent(employeeId)}`}
                onClick={() => {
                  if (!confirmOverviewLeave()) return;
                  router.push(`/hr/leave/balances?employeeId=${encodeURIComponent(employeeId)}`);
                }}
              >
                Leave Balance
              </Button>
            ) : null}
            {canAttendance ? (
              <Button
                type="button"
                variant="secondary"
                data-nav-href={`/hr/attendance/employee?employeeId=${encodeURIComponent(employeeId)}`}
                onClick={() => {
                  if (!confirmOverviewLeave()) return;
                  router.push(`/hr/attendance/employee?employeeId=${encodeURIComponent(employeeId)}`);
                }}
              >
                Attendance
              </Button>
            ) : null}
            {canAttendance ? (
              <Button
                type="button"
                variant="secondary"
                data-nav-href={`/hr/reports/attendance?employeeId=${encodeURIComponent(employeeId)}`}
                onClick={() => {
                  if (!confirmOverviewLeave()) return;
                  router.push(`/hr/reports/attendance?employeeId=${encodeURIComponent(employeeId)}`);
                }}
              >
                Monthly Attendance Reports
              </Button>
            ) : null}
            {canDelete ? (
              <Button
                type="button"
                variant="destructive"
                disabled={isBusy}
                onClick={() => setDeleteModalOpen(true)}
              >
                Delete
              </Button>
            ) : null}
            {canEdit ? (
              <Button
                type="button"
                onClick={() => overviewFormRef.current?.requestSubmit()}
                disabled={!overviewDirty || isBusy}
              >
                {busyKey === 'overview' ? 'Saving...' : overviewDirty ? 'Save changes' : 'Saved'}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Tab bar */}
        <div className="flex flex-wrap gap-1 border-t border-white/5 bg-slate-950 px-4 py-2 sm:px-6">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleTabChange(t.id)}
              className={[
                'rounded-lg px-4 py-2 text-left text-sm transition-colors',
                tab === t.id
                  ? 'bg-white/10 text-white shadow-sm'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200',
              ].join(' ')}
            >
              <span className="font-medium">{t.label}</span>
              <span className="mt-0.5 block text-[11px] font-normal text-slate-500">{t.hint}</span>
            </button>
          ))}
        </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_minmax(12rem,18rem)]">
        <div className="min-w-0 space-y-6">
          {isBusy && (
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 px-4 py-2 text-xs text-emerald-200">
              Saving changes... please wait.
            </div>
          )}

          <form
            key={emp.updatedAt}
            ref={overviewFormRef}
            onSubmit={onSaveOverview}
            onInput={() => syncOverviewDirty()}
            onChange={() => syncOverviewDirty()}
            className={cn('space-y-4', tab !== 'overview' && 'hidden')}
            aria-hidden={tab !== 'overview'}
          >
              <section className={sectionClass}>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-400/90">Personal identity</h2>
                <div className={sectionGrid}>
                  <label className="block sm:col-span-2 lg:col-span-3">
                    <span className={labelClass}>Full legal name</span>
                    <input name="fullName" required defaultValue={emp.fullName} disabled={!canEdit} className={fieldClass} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Preferred name</span>
                    <input name="preferredName" defaultValue={emp.preferredName ?? ''} disabled={!canEdit} className={fieldClass} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Employee code</span>
                    <input
                      name="employeeCode"
                      defaultValue={emp.employeeCode}
                      readOnly
                      disabled
                      className={fieldClass}
                    />
                    <span className="mt-1 block text-[11px] text-slate-500">Assigned by the system from Employee ID format.</span>
                  </label>
                  <label className="block">
                    <span className={labelClass}>Nationality (country)</span>
                    <NationalitySearchSelect
                      name="nationality"
                      value={nationality}
                      onChange={(next) => {
                        setNationality(next);
                        syncOverviewDirty(undefined, { nationality: next });
                      }}
                      disabled={!canEdit}
                      inputClassName={searchInputClass}
                    />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Date of birth</span>
                    <DateField name="dateOfBirth" defaultValue={toInputDate(emp.dateOfBirth)} disabled={!canEdit} className={fieldClass} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Gender</span>
                    <CatalogSearchSelect
                      name="gender"
                      value={gender}
                      onChange={(next) => {
                        setGender(next);
                        syncOverviewDirty(undefined, { gender: next });
                      }}
                      options={GENDER_OPTIONS}
                      disabled={!canEdit}
                      placeholder="Search gender…"
                      inputClassName={searchInputClass}
                      allowLegacyValue={false}
                    />
                  </label>
                </div>
              </section>

              <section className={sectionClass}>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-400/90">Contact</h2>
                <div className={sectionGrid}>
                  <label className="block">
                    <span className={labelClass}>Work / personal email</span>
                    <input name="email" type="email" defaultValue={emp.email ?? ''} disabled={!canEdit} className={fieldClass} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Mobile</span>
                    <input name="phone" defaultValue={emp.phone ?? ''} disabled={!canEdit} className={fieldClass} />
                  </label>
                </div>
              </section>

              <section className={sectionClass}>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-400/90">Employment & workforce</h2>
                <div className={sectionGrid}>
                  <label className="block sm:col-span-2 lg:col-span-3">
                    <span className={labelClass}>Designation</span>
                    <EmployeeMetaSelect
                      kind="DESIGNATION"
                      name="designation"
                      value={designation}
                      onValueChange={(next) => {
                        setDesignation(next);
                        syncOverviewDirty(undefined, { designation: next });
                      }}
                      disabled={!canEdit}
                      fieldClass={searchInputClass}
                    />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Department</span>
                    <EmployeeMetaSelect
                      kind="DEPARTMENT"
                      name="department"
                      value={department}
                      onValueChange={(next) => {
                        setDepartment(next);
                        syncOverviewDirty(undefined, { department: next });
                      }}
                      disabled={!canEdit}
                      fieldClass={searchInputClass}
                    />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Employment type</span>
                    <EmployeeMetaSelect
                      kind="EMPLOYMENT_TYPE"
                      name="employmentType"
                      value={employmentType}
                      onValueChange={(next) => {
                        setEmploymentType(next);
                        syncOverviewDirty(undefined, { employmentType: next });
                      }}
                      disabled={!canEdit}
                      fieldClass={searchInputClass}
                    />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Signature group</span>
                    <EmployeeMetaSelect
                      kind="SIGNATURE_GROUP"
                      name="signatureGroup"
                      value={signatureGroup}
                      onValueChange={(next) => {
                        setSignatureGroup(next);
                        syncOverviewDirty(undefined, { signatureGroup: next });
                      }}
                      disabled={!canEdit}
                      fieldClass={searchInputClass}
                      emptyLabel="None"
                    />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Workforce role type</span>
                    <CatalogSearchSelect
                      name="employeeType"
                      value={workforceRoleType}
                      onChange={(next) => {
                        setWorkforceRoleType(next);
                        syncOverviewDirty(undefined, { employeeType: next });
                      }}
                      options={workforceRoleOptions}
                      disabled={!canEdit}
                      placeholder="Search workforce role…"
                      inputClassName={searchInputClass}
                      allowLegacyValue={false}
                    />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Visa holding</span>
                    <CatalogSearchSelect
                      name="visaHolding"
                      value={visaHolding}
                      onChange={(next) => {
                        setVisaHolding(next);
                        syncOverviewDirty(undefined, { visaHolding: next });
                      }}
                      options={visaHoldingOptionList}
                      disabled={!canEdit}
                      placeholder="Search visa holding…"
                      inputClassName={searchInputClass}
                      allowLegacyValue={false}
                    />
                  </label>
                  <label className="block sm:col-span-2 lg:col-span-3">
                    <span className={labelClass}>Expertise (multi-select)</span>
                    <div className="mt-0.5">
                      <MultiSelectDropdown
                        options={(expertiseCatalog.length ? expertiseCatalog : [...WORKFORCE_EXPERTISE_OPTIONS]).map((ex) => ({
                          value: ex,
                          label: ex,
                        }))}
                        value={selectedExpertises}
                        onChange={(next) => {
                          setSelectedExpertises(next);
                          requestAnimationFrame(() => syncOverviewDirty(next));
                        }}
                        placeholder="Select expertise..."
                        disabled={!canEdit}
                      />
                    </div>
                  </label>
                  <label className="block">
                    <span className={labelClass}>Hire date</span>
                    <DateField name="hireDate" defaultValue={toInputDate(emp.hireDate)} disabled={!canEdit} className={fieldClass} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Termination date</span>
                    <DateField name="terminationDate" defaultValue={toInputDate(emp.terminationDate)} disabled={!canEdit} className={fieldClass} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Employment status</span>
                    <CatalogSearchSelect
                      name="status"
                      value={employmentStatus}
                      onChange={(next) => {
                        setEmploymentStatus(next);
                        syncOverviewDirty(undefined, { status: next });
                      }}
                      options={EMPLOYMENT_STATUS_OPTIONS}
                      disabled={!canEdit}
                      placeholder="Search employment status…"
                      inputClassName={searchInputClass}
                      allowLegacyValue={false}
                    />
                  </label>
                </div>
              </section>

              <section className={sectionClass}>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-400/90">Emergency & medical</h2>
                <div className={sectionGrid}>
                  <label className="block">
                    <span className={labelClass}>Emergency contact name</span>
                    <input name="emergencyContactName" defaultValue={emp.emergencyContactName ?? ''} disabled={!canEdit} className={fieldClass} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Emergency contact phone</span>
                    <input name="emergencyContactPhone" defaultValue={emp.emergencyContactPhone ?? ''} disabled={!canEdit} className={fieldClass} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Blood group</span>
                    <input name="bloodGroup" defaultValue={emp.bloodGroup ?? ''} disabled={!canEdit} className={fieldClass} placeholder="e.g. O+" />
                  </label>
                </div>
              </section>

              {canEdit && (
                <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 shadow-sm dark:border-amber-500/15 dark:bg-amber-950/10">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-200/90">HR notes</h2>
                  <label className="mt-3 block">
                    <span className={labelClass}>Admin notes</span>
                    <textarea
                      name="adminNotes"
                      rows={3}
                      defaultValue={emp.adminNotes ?? ''}
                      className={`${fieldClass} min-h-18 py-1.5`}
                      placeholder="Onboarding notes, compliance flags..."
                    />
                  </label>
                </section>
              )}

            </form>

          {tab === 'visa' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-white">Visa & Contract</h2>
                  <p className="text-sm text-slate-500">Track visa periods, contract windows, and compliance notes.</p>
                </div>
                {canVisaCreate && !showVisaForm && !editingVisa && (
                  <Button
                    type="button"
                    onClick={() => {
                      setEditingVisa(null);
                      setShowVisaForm(true);
                    }}
                  >
                    Add period
                  </Button>
                )}
              </div>

              {(showVisaForm || editingVisa) && (editingVisa ? canVisaEdit : canVisaCreate) && (
                <form
                  key={editingVisa?.id ?? 'new'}
                  onSubmit={submitVisa}
                  className="rounded-2xl border border-emerald-500/20 bg-emerald-950/10 p-6 space-y-4"
                >
                  <h3 className="text-sm font-medium text-emerald-200">{editingVisa ? 'Edit period' : 'New period'}</h3>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block sm:col-span-2">
                      <span className={labelClass}>Label</span>
                      <input name="label" required defaultValue={editingVisa?.label} className={fieldClass} placeholder="e.g. Residence visa 2025-2027" />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Sponsor</span>
                      <input name="sponsorType" defaultValue={editingVisa?.sponsorType ?? ''} className={fieldClass} placeholder="Company / spouse..." />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Visa type</span>
                      <input name="visaType" defaultValue={editingVisa?.visaType ?? ''} className={fieldClass} />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Start</span>
                      <DateField name="startDate" required defaultValue={toInputDate(editingVisa?.startDate)} className={fieldClass} />
                    </label>
                    <label className="block">
                      <span className={labelClass}>End</span>
                      <DateField name="endDate" required defaultValue={toInputDate(editingVisa?.endDate)} className={fieldClass} />
                    </label>
                    <label className="block sm:col-span-2">
                      <span className={labelClass}>Status</span>
                      <select name="status" defaultValue={editingVisa?.status ?? 'DRAFT'} className={fieldClass}>
                        {['DRAFT', 'ACTIVE', 'EXPIRED', 'CANCELLED'].map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block sm:col-span-2">
                      <span className={labelClass}>Notes</span>
                      <textarea name="notes" rows={3} defaultValue={editingVisa?.notes ?? ''} className={fieldClass} />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" disabled={isBusy}>
                      {busyKey === 'visa-create' || busyKey === 'visa-update'
                        ? editingVisa
                          ? 'Updating...'
                          : 'Creating...'
                        : editingVisa
                          ? 'Update'
                          : 'Create'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setShowVisaForm(false);
                        setEditingVisa(null);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}

              <ListTable className="rounded-2xl border border-white/10 bg-popover">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-white/10 bg-slate-950/80 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Period</th>
                      <th className="px-4 py-3">Validity</th>
                      <th className="px-4 py-3">Status</th>
                      {canVisaShowActions && <RowActionsHead />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {emp.visaPeriods.length === 0 ? (
                      <tr>
                        <td colSpan={canVisaShowActions ? 4 : 3} className="px-4 py-8 text-center text-slate-500">
                          No visa periods recorded yet.
                        </td>
                      </tr>
                    ) : (
                      emp.visaPeriods.map((v) => {
                        const relatedDocs = emp.documents.filter((d) => d.visaPeriod?.id === v.id);
                        const days = daysUntil(v.endDate);
                        const isExpanded = expandedVisaId === v.id;
                        return (
                        <Fragment key={v.id}>
                        <tr
                          className={canVisaEdit ? 'cursor-pointer text-slate-200 hover:bg-white/5' : 'text-slate-200'}
                          {...(canVisaEdit && !isBusy ? openOnDoubleClick(() => editVisa(v)) : undefined)}
                        >
                          <td className="px-4 py-3">
                            <div className="font-medium text-white">{v.label}</div>
                            <div className="text-xs text-slate-500">
                              {[v.sponsorType, v.visaType].filter(Boolean).join(' / ') || '-'}
                            </div>
                            <button
                              type="button"
                              className="mt-1 text-[11px] text-slate-400 hover:text-slate-200"
                              onClick={() => setExpandedVisaId((curr) => (curr === v.id ? null : v.id))}
                            >
                              {isExpanded ? 'Hide related documents' : `Show related documents (${relatedDocs.length})`}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-300">
                            <div className="font-medium">{validityLabel(days)}</div>
                            <div className="text-slate-500 font-mono">
                              {toInputDate(v.startDate)} to {toInputDate(v.endDate)}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <VisaStatusPill status={v.status} />
                          </td>
                          {canVisaShowActions && (
                            <RowActionsCell
                              actions={[
                                canVisaEdit && { label: 'Edit', icon: Pencil, disabled: isBusy, onClick: () => editVisa(v) },
                                canVisaDelete && { label: 'Delete', icon: Trash2, tone: 'danger', disabled: isBusy, onClick: () => deleteVisa(v.id) },
                              ]}
                            />
                          )}
                        </tr>
                        {isExpanded && (
                          <tr>
                            <td colSpan={canVisaShowActions ? 4 : 3} className="px-4 pb-4">
                              <div className="rounded-lg border border-white/10 bg-slate-950/40 p-3">
                                {relatedDocs.length === 0 ? (
                                  <p className="text-xs text-slate-500">No related documents linked to this visa period.</p>
                                ) : (
                                  <div className="space-y-2">
                                    {relatedDocs.map((d) => (
                                      <div key={d.id} className="flex items-center justify-between gap-2 rounded border border-white/5 bg-slate-900/40 px-3 py-2 text-xs">
                                        <div>
                                          <p className="font-medium text-slate-200">{employeeDocumentDisplayName(d)}</p>
                                          <p className="text-slate-500">{d.documentNumber ?? 'No number'} / {d.expiryDate ? toInputDate(d.expiryDate) : 'No expiry'}</p>
                                        </div>
                                        <RowActions
                                          actions={[
                                            Boolean(d.mediaUrl) && { label: 'Open file', icon: ExternalLink, onClick: () => openDocumentFile(d.mediaUrl) },
                                          ]}
                                        />
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                        </Fragment>
                      )})
                    )}
                  </tbody>
                </table>
              </ListTable>
            </div>
          )}

          {tab === 'documents' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                <h2 className="text-lg font-semibold text-white">Documents</h2>
                <p className="text-sm text-slate-500">
                  Passport, Emirates ID, insurance, licences, or any custom-titled document. Upload PDF or images for each record.
                </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canCatalogTypes && (
                    <Button
                      type="button"
                      variant="secondary"
                      data-nav-href="/hr/settings/document-types"
                      onClick={() => {
                        if (!confirmOverviewLeave()) return;
                        router.push('/hr/settings/document-types');
                      }}
                    >
                      Manage document types
                    </Button>
                  )}
                  {canDocCreate && (
                    <Button type="button" disabled={isBusy} onClick={() => setShowAddDocumentModal(true)}>
                      Add document
                    </Button>
                  )}
                </div>
              </div>

              {viewingDoc && canDocView && (
                <Modal
                  isOpen
                  onClose={() => {
                    if (!isBusy) setViewingDoc(null);
                  }}
                  title={employeeDocumentDisplayName(viewingDoc)}
                  size="lg"
                >
                  <div className="space-y-6">
                    <dl className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <dt className={labelClass}>Document</dt>
                        <dd className="mt-1 text-sm text-white">{employeeDocumentDisplayName(viewingDoc)}</dd>
                      </div>
                      <div>
                        <dt className={labelClass}>Type</dt>
                        <dd className="mt-1 text-sm text-slate-200">
                          {isEmployeeDocumentCustomTitle(viewingDoc)
                            ? 'Custom title'
                            : viewingDoc.documentType.name}
                        </dd>
                      </div>
                      <div>
                        <dt className={labelClass}>Document number</dt>
                        <dd className="mt-1 font-mono text-sm text-slate-200">{viewingDoc.documentNumber ?? '-'}</dd>
                      </div>
                      <div>
                        <dt className={labelClass}>Issuing authority</dt>
                        <dd className="mt-1 text-sm text-slate-200">{viewingDoc.issuingAuthority ?? '-'}</dd>
                      </div>
                      <div>
                        <dt className={labelClass}>Issue date</dt>
                        <dd className="mt-1 text-sm text-slate-200">
                          {viewingDoc.issueDate ? toInputDate(viewingDoc.issueDate) : '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className={labelClass}>Expiry date</dt>
                        <dd className="mt-1 text-sm text-slate-200">
                          {viewingDoc.expiryDate ? toInputDate(viewingDoc.expiryDate) : '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className={labelClass}>Validity</dt>
                        <dd className="mt-1 text-sm text-slate-200">
                          {validityLabel(daysUntil(viewingDoc.expiryDate))}
                        </dd>
                      </div>
                      <div>
                        <dt className={labelClass}>Visa link</dt>
                        <dd className="mt-1 text-sm text-slate-200">{viewingDoc.visaPeriod?.label ?? '-'}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className={labelClass}>Notes</dt>
                        <dd className="mt-1 whitespace-pre-wrap text-sm text-slate-300">{viewingDoc.notes?.trim() || '-'}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className={labelClass}>Employee portal</dt>
                        <dd className="mt-1 text-sm text-slate-200">
                          {viewingDoc.portalViewEnabled
                            ? viewingDoc.portalDownloadEnabled
                              ? 'View and download enabled'
                              : 'View enabled'
                            : 'Hidden (count only)'}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className={labelClass}>Attached file</dt>
                        <dd className="mt-1 text-sm">
                          {viewingDoc.mediaUrl ? (
                            <a
                              href={driveFileWebViewUrl(viewingDoc.mediaUrl) ?? '#'}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-emerald-400 hover:text-emerald-300"
                            >
                              Open file
                            </a>
                          ) : (
                            <span className="text-slate-500">No file uploaded</span>
                          )}
                        </dd>
                      </div>
                    </dl>
                    <div className="flex flex-wrap justify-end gap-2 border-t border-white/10 pt-4">
                      <Button type="button" variant="ghost" disabled={isBusy} onClick={() => setViewingDoc(null)}>
                        Close
                      </Button>
                      {viewingDoc.mediaUrl && (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            const url = driveFileWebViewUrl(viewingDoc.mediaUrl);
                            if (url) window.open(url, '_blank', 'noopener,noreferrer');
                          }}
                        >
                          Open file
                        </Button>
                      )}
                      {(canDocEdit || canDocDelete) && (
                        <>
                          {canDocEdit && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => {
                                setEditingDoc(viewingDoc);
                                setViewingDoc(null);
                              }}
                            >
                              Edit
                            </Button>
                          )}
                          {canDocDelete && (
                            <Button
                              type="button"
                              variant="destructive"
                              disabled={isBusy}
                              onClick={() => void deleteDocument(viewingDoc)}
                            >
                              Remove
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </Modal>
              )}

              {editingDoc && canDocEdit && (
                <Modal
                  isOpen
                  onClose={() => {
                    if (!isBusy) setEditingDoc(null);
                  }}
                  title="Edit document"
                  size="lg"
                >
                  <form key={editingDoc.id} onSubmit={saveEditedDocument} className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block">
                      <span className={labelClass}>Type</span>
                      <select
                        name="documentTypeId"
                        required
                        defaultValue={
                          isEmployeeDocumentCustomTitle(editingDoc)
                            ? CUSTOM_EMPLOYEE_DOC_TYPE_VALUE
                            : editingDoc.documentType.id
                        }
                        className={fieldClass}
                      >
                        {catalogDocTypesForSelect.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                            {!t.isActive ? ' (inactive)' : ''}
                          </option>
                        ))}
                        {otherDocType && (
                          <option value={CUSTOM_EMPLOYEE_DOC_TYPE_VALUE}>Custom title…</option>
                        )}
                      </select>
                    </label>
                    {otherDocType && (
                      <label className="block">
                        <span className={labelClass}>Document title</span>
                        <input
                          name="customTitle"
                          defaultValue={readEmployeeDocumentCustomTitle(editingDoc.customFields) ?? ''}
                          className={fieldClass}
                          placeholder="e.g. Training certificate"
                        />
                        <span className="mt-1 block text-xs text-slate-500">Required when type is Custom title.</span>
                      </label>
                    )}
                    <label className="block">
                      <span className={labelClass}>Link to visa period</span>
                      <select name="visaPeriodId" defaultValue={editingDoc.visaPeriod?.id ?? ''} className={fieldClass}>
                        <option value="">- None -</option>
                        {emp.visaPeriods.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className={labelClass}>Document number</span>
                      <input name="documentNumber" defaultValue={editingDoc.documentNumber ?? ''} className={fieldClass} />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Issuing authority</span>
                      <input name="issuingAuthority" defaultValue={editingDoc.issuingAuthority ?? ''} className={fieldClass} />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Issue date</span>
                      <DateField name="issueDate" defaultValue={toInputDate(editingDoc.issueDate)} className={fieldClass} />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Expiry date</span>
                      <DateField name="expiryDate" defaultValue={toInputDate(editingDoc.expiryDate)} className={fieldClass} />
                    </label>
                    <label className="block sm:col-span-2">
                      <span className={labelClass}>Notes</span>
                      <textarea name="notes" rows={2} defaultValue={editingDoc.notes ?? ''} className={fieldClass} />
                    </label>
                    <DocumentPortalSelfServiceFields
                      portalViewEnabled={editPortalViewEnabled}
                      portalDownloadEnabled={editPortalDownloadEnabled}
                      onPortalViewChange={setEditPortalViewEnabled}
                      onPortalDownloadChange={setEditPortalDownloadEnabled}
                      labelClass={labelClass}
                    />
                    <div className="block sm:col-span-2">
                      <span className={labelClass}>Replace file (PDF / JPEG / PNG / WebP)</span>
                      <FileInput name="documentEditFile" accept=".pdf,image/jpeg,image/png,image/webp" className={fieldClass} />
                    </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="ghost" disabled={isBusy} onClick={() => setEditingDoc(null)}>
                        Cancel
                      </Button>
                      <Button type="submit" disabled={isBusy}>
                        {busyKey === 'document-update' ? 'Saving...' : 'Save changes'}
                      </Button>
                    </div>
                  </form>
                </Modal>
              )}

              {canDocCreate && showAddDocumentModal && (
                <Modal
                  isOpen
                  onClose={() => {
                    if (!isBusy) {
                      setShowAddDocumentModal(false);
                      setAddDocTypeSelection('');
                      setAddPortalViewEnabled(false);
                      setAddPortalDownloadEnabled(false);
                    }
                  }}
                  title="Add document"
                  size="lg"
                >
                  <form onSubmit={addDocument} className="space-y-4">
                    {!canAddDocuments ? (
                      <p className="text-sm text-amber-200/90">No document types yet. Add them from Settings {'>'} Human Resources {'>'} Employment Setup {'>'} Document types.</p>
                    ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block">
                      <span className={labelClass}>Type</span>
                      <select
                        name="documentTypeId"
                        required
                        value={addDocTypeSelection || catalogDocTypesForSelect.find((t) => t.isActive)?.id || CUSTOM_EMPLOYEE_DOC_TYPE_VALUE}
                        onChange={(e) => setAddDocTypeSelection(e.target.value)}
                        className={fieldClass}
                      >
                        {catalogDocTypesForSelect.map((t) => (
                          <option key={t.id} value={t.id} disabled={!t.isActive}>
                            {t.name}
                            {!t.isActive ? ' (inactive)' : ''}
                          </option>
                        ))}
                        {otherDocType && (
                          <option value={CUSTOM_EMPLOYEE_DOC_TYPE_VALUE}>Custom title…</option>
                        )}
                      </select>
                    </label>
                    {otherDocType && addDocTypeSelection === CUSTOM_EMPLOYEE_DOC_TYPE_VALUE && (
                      <label className="block">
                        <span className={labelClass}>Document title</span>
                        <input
                          name="customTitle"
                          required
                          className={fieldClass}
                          placeholder="e.g. Safety induction letter"
                        />
                      </label>
                    )}
                    <label className="block">
                      <span className={labelClass}>Link to visa period</span>
                      <select name="visaPeriodId" className={fieldClass} disabled={emp.visaPeriods.length === 0}>
                        <option value="">- None -</option>
                        {emp.visaPeriods.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className={labelClass}>Document number</span>
                      <input name="documentNumber" className={fieldClass} />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Issuing authority</span>
                      <input name="issuingAuthority" className={fieldClass} />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Issue date</span>
                      <DateField name="issueDate" className={fieldClass} />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Expiry date</span>
                      <DateField name="expiryDate" className={fieldClass} />
                    </label>
                    <label className="block sm:col-span-2">
                      <span className={labelClass}>Notes</span>
                      <textarea name="notes" rows={2} className={fieldClass} />
                    </label>
                    <DocumentPortalSelfServiceFields
                      portalViewEnabled={addPortalViewEnabled}
                      portalDownloadEnabled={addPortalDownloadEnabled}
                      onPortalViewChange={setAddPortalViewEnabled}
                      onPortalDownloadChange={setAddPortalDownloadEnabled}
                      labelClass={labelClass}
                    />
                    <div className="block sm:col-span-2">
                      <span className={labelClass}>Upload scan (PDF / JPEG / PNG / WebP)</span>
                      <FileInput name="documentFile" accept=".pdf,image/jpeg,image/png,image/webp" className={fieldClass} />
                    </div>
                    </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="ghost" disabled={isBusy} onClick={() => setShowAddDocumentModal(false)}>
                        Cancel
                      </Button>
                      {canAddDocuments && (
                        <Button type="submit" disabled={isBusy}>
                          {busyKey === 'document-create' ? 'Saving...' : 'Add document'}
                        </Button>
                      )}
                    </div>
                  </form>
                </Modal>
              )}

              {!canDocView ? (
                <p className="text-slate-500">You cannot view documents.</p>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-slate-500">Double-click a row to view details.</p>
                  <ListTable className="rounded-2xl border border-white/10 bg-popover">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-white/10 bg-slate-950/80 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Document</th>
                        <th className="px-4 py-3">Number</th>
                        <th className="px-4 py-3">Validity</th>
                        <th className="px-4 py-3">Visa link</th>
                        <RowActionsHead />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {emp.documents.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                            No documents on file.
                          </td>
                        </tr>
                      ) : (
                        emp.documents.map((d) => {
                          const validityDays = daysUntil(d.expiryDate);
                          return (
                          <tr
                            key={d.id}
                            className="group cursor-pointer text-slate-600 transition-colors duration-150 hover:bg-muted/50 dark:text-slate-200 dark:hover:bg-white/5"
                            {...openOnDoubleClick(() => setViewingDoc(d))}
                          >
                            <td className="px-4 py-3 font-medium text-slate-900 transition-colors group-hover:text-emerald-800 dark:text-white dark:group-hover:text-emerald-100">
                              {employeeDocumentDisplayName(d)}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">{d.documentNumber ?? '-'}</td>
                            <td className={`px-4 py-3 text-xs font-medium ${validityToneClass(validityDays)}`}>
                              {validityLabel(validityDays)}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600 transition-colors group-hover:text-slate-900 dark:text-slate-300 dark:group-hover:text-slate-100">
                              {d.visaPeriod?.label ?? '-'}
                            </td>
                            <RowActionsCell
                              actions={[
                                { label: 'View', icon: Eye, onClick: () => setViewingDoc(d) },
                                Boolean(d.mediaUrl) && { label: 'Open file', icon: ExternalLink, onClick: () => openDocumentFile(d.mediaUrl) },
                              ]}
                            />
                          </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                  </ListTable>
                </div>
              )}

              <EmployeeExtraFiles
                employeeId={employeeId}
                canView={canDocView}
                canCreate={canDocCreate}
                canDelete={canDocDelete}
              />
            </div>
          )}

          {tab === 'records' && (
            <EmployeeRecords employeeId={employeeId} canEditWarnings={canEdit} canPayroll={canPayroll} />
          )}

          {tab === 'compensation' && canCompensation && (
            <div className="rounded-2xl border border-white/10 bg-slate-900/35 p-6">
              <EmployeeCompensationPanel
                employeeId={employeeId}
                companyId={emp.companyId}
                canCreate={canCompensationAdd}
                canRecordChange={canCompensationRecordChange}
                canEditPackage={canCompensationEditPackage}
                canDelete={canCompensationDelete}
              />
            </div>
          )}

          {tab === 'access' && canAccountAccess && (
            <div className="rounded-2xl border border-white/10 bg-slate-900/35 p-6 space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-white">Employee portal</h2>
                <p className="mt-2 text-sm text-slate-400 leading-relaxed">
                  When this employee has an email, you can <strong className="text-slate-200">create or link a User</strong> automatically so they can sign in with{' '}
                  <strong className="text-slate-200">Google</strong> (same email). Self-service still respects the portal access toggle below.
                </p>
                <p className="mt-2 text-sm text-slate-500">
                  You can still paste a user id below if you need a manual link. New employees created with an email are provisioned by default.
                </p>
              </div>
              {canAccountAccessEdit && (
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-slate-950/40 p-4">
                  <input
                    type="checkbox"
                    checked={emp.portalEnabled}
                    disabled={busyKey === 'portal'}
                    className="h-4 w-4 rounded border-white/20 bg-slate-950 text-emerald-600"
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      setBusyKey('portal');
                      void patchEmployee(
                        { portalEnabled: enabled },
                        {
                          updateLocal: true,
                          successMessage: enabled ? 'Portal access enabled' : 'Portal access disabled',
                        }
                      ).finally(() => setBusyKey(null));
                    }}
                  />
                  <span className="text-sm text-slate-300">Allow employee self-service portal</span>
                </label>
              )}
              {canAccountAccessCreate && emp.email && (
                <div className="rounded-xl border border-white/10 bg-slate-950/40 p-4">
                  <p className="text-sm text-slate-300">
                    Email on file: <span className="font-mono text-emerald-200/90">{emp.email}</span>
                  </p>
                  <Button type="button" className="mt-3" onClick={() => void provisionLogin()}>
                    Create or link login for this email
                  </Button>
                </div>
              )}
              {emp.userLink ? (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/20 p-4">
                  <p className="text-sm text-slate-300">
                    Linked account: <span className="font-medium text-white">{emp.userLink.email}</span>
                  </p>
                  <p className="mt-1 text-xs text-slate-500 font-mono">{emp.userLink.id}</p>
                  {canAccountAccessDelete && (
                    <Button type="button" variant="destructive" className="mt-4" onClick={unlinkPortal}>
                      Unlink account
                    </Button>
                  )}
                </div>
              ) : (
                canAccountAccessCreate && (
                  <div className="space-y-3">
                    <label className="block max-w-md">
                      <span className={labelClass}>User id (from Users admin)</span>
                      <input
                        value={linkUserId}
                        onChange={(e) => setLinkUserId(e.target.value)}
                        placeholder="Paste user cuid..."
                        className={fieldClass}
                      />
                    </label>
                    <Button type="button" onClick={linkPortal}>
                      Link user
                    </Button>
                  </div>
                )
              )}
              {!emp.userLink && !canAccountAccessCreate && !canAccountAccessEdit && (
                <p className="text-sm text-slate-500">No portal link. Contact HR to set up access.</p>
              )}
            </div>
          )}
        </div>

        {/* Sidebar - record metadata */}
        <aside className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Record</h3>
            <dl className="mt-4 space-y-3 text-sm">
              <div>
                <dt className="text-slate-500">Created</dt>
                <dd className="font-mono text-xs text-slate-300">{formatDateTime(emp.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Last updated</dt>
                <dd className="font-mono text-xs text-slate-300">{formatDateTime(emp.updatedAt)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Documents on file</dt>
                <dd className="text-2xl font-semibold text-white">{emp.documents.length}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Visa periods</dt>
                <dd className="text-2xl font-semibold text-white">{emp.visaPeriods.length}</dd>
              </div>
            </dl>
          </div>
          <div className="rounded-2xl border border-dashed border-white/10 bg-slate-950/30 p-5 text-xs leading-relaxed text-slate-500">
            Lifetime profile: keep dates accurate for compliance. Document scans are uploaded to Drive automatically.
          </div>
        </aside>
      </div>

      <EmployeeDeleteModal
        isOpen={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        employee={emp ? { id: emp.id, fullName: emp.fullName, employeeCode: emp.employeeCode } : null}
        onDeleted={() => router.push(readHrEmployeesDirectoryUrl())}
      />
    </div>
  );
}

function VisaStatusPill({ status }: { status: string }) {
  const map: Record<string, 'gray' | 'green' | 'yellow' | 'red'> = {
    DRAFT: 'gray',
    ACTIVE: 'green',
    EXPIRED: 'yellow',
    CANCELLED: 'red',
  };
  const variant = map[status] ?? 'gray';
  const c =
    variant === 'green'
      ? 'bg-emerald-900/40 text-emerald-200 ring-emerald-500/25'
      : variant === 'yellow'
        ? 'bg-amber-900/30 text-amber-200 ring-amber-500/25'
        : variant === 'red'
          ? 'bg-red-900/35 text-red-200 ring-red-500/25'
          : 'bg-slate-800 text-slate-300 ring-white/10';
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${c}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

