import HrCompanyGate from '@/components/hr/HrCompanyGate';
import HrPageChrome from '@/components/hr/HrPageChrome';

export default function HrLayout({ children }: { children: React.ReactNode }) {
  return (
    <HrPageChrome>
      <HrCompanyGate>{children}</HrCompanyGate>
    </HrPageChrome>
  );
}
