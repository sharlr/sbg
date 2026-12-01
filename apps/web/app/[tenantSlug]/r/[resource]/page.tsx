'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AttachmentsModal } from '@/components/Attachments';
import { ResourcePage } from '@/components/ResourcePage';
import { useTenant } from '@/components/TenantShell';
import { ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

export default function GenericResourcePage() {
  const { resource } = useParams<{ resource: string }>();
  const { href, can } = useTenant();
  const { tr } = useI18n();
  const [assigning, setAssigning] = useState<{ row: any; reload: () => void } | null>(null);
  const [files, setFiles] = useState<{ type: 'contract' | 'client' | 'supplier'; row: any } | null>(null);
  const fileType = ({ contracts: 'contract', clients: 'client', suppliers: 'supplier' } as const)[resource as 'contracts'];
  const filesBtn = (row: any) => fileType && (
    <button className="link" onClick={() => setFiles({ type: fileType, row })}>📎 {tr('Files', 'Fichiers')}</button>
  );

  const rowActions = (row: any, reload: () => void) => {
    if (resource === 'clients') return <><Link href={href(`clients/${row.id}`)}>{tr('History', 'Historique')}</Link><Link href={href(`statement?clientId=${row.id}`)}>{tr('Statement', 'Relevé')}</Link>{filesBtn(row)}</>;
    if (fileType) return filesBtn(row);
    if (resource === 'work-orders') {
      return <><Link href={href(`work-orders/${row.id}`)}>🖨 {tr('Completion sheet', 'Fiche de clôture')}</Link>{can('workorders.write') && <button className="link" onClick={() => setAssigning({ row, reload })}>{tr('Assign', 'Affecter')}</button>}</>;
    }
    if (resource === 'client-locations') {
      return <a href={`https://www.openstreetmap.org/?mlat=${row.latitude}&mlon=${row.longitude}#map=17/${row.latitude}/${row.longitude}`} target="_blank" rel="noreferrer">{tr('Map', 'Carte')}</a>;
    }
    return null;
  };

  return (
    <>
      <ResourcePage key={resource} resource={resource} rowActions={rowActions} />
      {files && <AttachmentsModal type={files.type} entityId={files.row.id} title={files.row.title ?? files.row.legalName ?? files.row.name ?? ''} onClose={() => setFiles(null)} />}
      {assigning && <AssignModal workOrder={assigning.row} onClose={() => { setAssigning(null); assigning.reload(); }} />}
    </>
  );
}

function AssignModal({ workOrder, onClose }: { workOrder: any; onClose: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const employees = useApi<{ id: string; label: string }[]>(`${base}/r/employees/options`);
  const current = useApi<{ employeeId: string }[]>(`${base}/work-orders/${workOrder.id}/assignees`);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const selected = picked ?? new Set(current.data?.map((a) => a.employeeId) ?? []);
  const act = useAction();

  async function save() {
    const ok = await act.run(() => api(`${base}/work-orders/${workOrder.id}/assignees`, { method: 'PUT', body: { employeeIds: [...selected] } }));
    if (ok) onClose();
  }

  return (
    <Modal title={`${tr('Assign technicians', 'Affecter des techniciens')} · ${workOrder.number}`} onClose={onClose}>
      {!current.data || !employees.data ? <p className="muted">…</p> : (
        <div className="checklist">
          {employees.data.map((e) => (
            <label key={e.id} className="check">
              <input type="checkbox" checked={selected.has(e.id)}
                onChange={(ev) => { const s = new Set(selected); if (ev.target.checked) s.add(e.id); else s.delete(e.id); setPicked(s); }} /> {e.label}
            </label>
          ))}
        </div>
      )}
      <ErrorText error={act.error || employees.error} />
      <div className="row"><button onClick={save} disabled={act.busy}>{tr('Save', 'Enregistrer')}</button></div>
    </Modal>
  );
}
