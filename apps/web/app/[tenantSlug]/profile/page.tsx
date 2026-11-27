'use client';
import { ProfileForm } from '@/components/ProfileForm';
import { useTenant } from '@/components/TenantShell';
import { useI18n } from '@/lib/i18n';

export default function TenantProfilePage() {
  const { me, reload } = useTenant();
  const { tr } = useI18n();
  return (
    <>
      <div className="page-head"><h1>{tr('My profile', 'Mon profil')}</h1></div>
      <ProfileForm me={me} onSaved={reload} />
    </>
  );
}
