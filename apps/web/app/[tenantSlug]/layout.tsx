'use client';
import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { TenantShell } from '@/components/TenantShell';

export default function TenantLayout({ children }: { children: ReactNode }) {
  const { tenantSlug } = useParams<{ tenantSlug: string }>();
  return <TenantShell slug={tenantSlug}>{children}</TenantShell>;
}
