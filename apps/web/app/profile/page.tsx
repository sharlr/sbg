'use client';
import { ProfileForm } from '@/components/ProfileForm';
import { Shell } from '@/components/Shell';

export default function ProfilePage() {
  return <Shell title="My profile">{(me) => <ProfileForm me={me} onSaved={() => window.location.reload()} />}</Shell>;
}
