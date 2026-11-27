'use client';
import { useRef, useState, type ChangeEvent } from 'react';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useTenant } from './TenantShell';
import { Empty, ErrorText, Modal, useAction, useApi } from './ui';

const MAX = 10 * 1024 * 1024;
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.docx,.xlsx';
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const icon = (mime: string) => (mime.includes('pdf') ? '📄' : mime.startsWith('image/') ? '🖼️' : mime.includes('sheet') ? '📊' : '📝');

export function toBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

/** Files attached to one record (signed contracts, ID documents, offers…). */
export function AttachmentsModal({ type, entityId, title, onClose }: { type: 'contract' | 'client' | 'supplier' | 'payment'; entityId: string; title: string; onClose: () => void }) {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const path = `${base}/files/${type}/${entityId}`;
  const list = useApi<{ items: any[]; canWrite: boolean }>(path);
  const act = useAction();
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    for (const file of files) {
      if (file.size > MAX) { act.setError(tr(`${file.name}: files are limited to 10 MB`, `${file.name} : fichiers limités à 10 Mo`)); return; }
      const ok = await act.run(async () => api(path, { method: 'POST', body: { fileName: file.name, data: await toBase64(file), ...(note && { note }) } }));
      if (!ok) return;
    }
    setNote('');
    await list.reload();
  }
  async function remove(f: any) {
    if (!confirm(tr(`Delete ${f.fileName}?`, `Supprimer ${f.fileName} ?`))) return;
    if (await act.run(() => api(`${path}/${f.id}`, { method: 'DELETE' }))) await list.reload();
  }

  return (
    <Modal title={`${tr('Files', 'Fichiers')} · ${title}`} onClose={onClose} wide>
      {list.data?.canWrite && (
        <div className="upload-zone">
          <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={upload} />
          <input placeholder={tr('Note (optional), e.g. Signed contract 2027', 'Note (facultatif), ex. Contrat signé 2027')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          <button type="button" onClick={() => input.current?.click()} disabled={act.busy}>{act.busy ? tr('Uploading…', 'Envoi…') : `⬆ ${tr('Attach files', 'Joindre des fichiers')}`}</button>
          <span className="muted small">PDF, PNG, JPEG, Word, Excel · {tr('max 10 MB each', '10 Mo max. chacun')}</span>
        </div>
      )}
      <ErrorText error={list.error || act.error} />
      {list.data && !list.data.items.length ? <Empty>{tr('No files attached yet.', 'Aucun fichier joint.')}</Empty> : (
        <table>
          <thead><tr><th>{tr('File', 'Fichier')}</th><th>{tr('Note', 'Note')}</th><th>{tr('Size', 'Taille')}</th><th>{tr('Added', 'Ajouté')}</th><th /></tr></thead>
          <tbody>{list.data?.items.map((f) => (
            <tr key={f.id}>
              <td><a href={`/api/v1${path}/${f.id}`} download={f.fileName}>{icon(f.mimeType)} {f.fileName}</a></td>
              <td>{f.note ?? <span className="muted">—</span>}</td>
              <td className="nowrap">{size(f.sizeBytes)}</td>
              <td className="nowrap">{date(f.createdAt, locale, true)}</td>
              <td className="actions">{list.data!.canWrite && <button className="link danger" onClick={() => remove(f)}>{tr('Delete', 'Supprimer')}</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Modal>
  );
}
