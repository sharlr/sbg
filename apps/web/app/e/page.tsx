'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { api, ApiError, type Me } from '@/lib/api';

/** Launch target for the "Nexus SBG - E" app: send the employee straight to their company's mobile page. */
export default function EmployeeLauncher() {
  const router = useRouter();
  useEffect(() => {
    api<Me>('/auth/me')
      .then((me) => router.replace(me.tenants.length ? `/${me.tenants[0].slug}/m` : '/select-tenant'))
      .catch((e) => router.replace(e instanceof ApiError && e.status === 401 ? '/login' : '/select-tenant'));
  }, [router]);
  return <main className="center-page"><p className="muted">Nexus SBG - E…</p></main>;
}
