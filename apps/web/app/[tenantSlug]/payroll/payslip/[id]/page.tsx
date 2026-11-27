'use client';
import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useTenant } from '@/components/TenantShell';

/** Old single-payslip link: the print page now handles one or many. */
export default function PayslipPage() {
  const { id } = useParams<{ id: string }>();
  const { href } = useTenant();
  const router = useRouter();
  useEffect(() => { router.replace(href(`payroll/print?ids=${id}`)); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
