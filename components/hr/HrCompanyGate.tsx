'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';

/** Pages that also work in the super-admin "All companies" view. */
const ALL_COMPANIES_PATHS = [
  /^\/hr\/employees$/,
  /^\/hr\/employees\/(?!new$|history$)[^/]+$/,
  /^\/hr\/employee-setup$/,
  /^\/hr\/payroll\/(preview|fines)$/,
];

const EMPLOYEE_PROFILE_PATH = /^\/hr\/employees\/(?!new$|history$)[^/]+$/;

/**
 * HR pages follow the company chosen in the sidebar. When it changes, the page
 * starts fresh, so nothing picked for the previous company (employee, open form)
 * stays behind.
 */
export default function HrCompanyGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const activeCompanyId = session?.user?.activeCompanyId ?? '';
  const [shownCompanyId, setShownCompanyId] = useState(activeCompanyId);
  const switching = shownCompanyId !== activeCompanyId;
  const leaveProfile = switching && EMPLOYEE_PROFILE_PATH.test(pathname);
  const dropEmployee = switching && searchParams.has('employeeId');
  if (switching && !leaveProfile && !dropEmployee) setShownCompanyId(activeCompanyId);

  useEffect(() => {
    if (leaveProfile) {
      router.replace('/hr/employees');
    } else if (dropEmployee) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete('employeeId');
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }
  }, [dropEmployee, leaveProfile, pathname, router, searchParams]);

  if (switching) return null;

  if (session?.user && !activeCompanyId && !ALL_COMPANIES_PATHS.some((path) => path.test(pathname))) {
    return (
      <div className="rounded-lg border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
        Choose a company in the sidebar to open this page.
      </div>
    );
  }

  return (
    <div key={activeCompanyId} className="contents">
      {children}
    </div>
  );
}
