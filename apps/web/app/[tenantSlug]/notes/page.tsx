'use client';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, Empty, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Note { id: string; body: string; isPrivate: boolean; createdAt: string; updatedAt: string; authorName: string; mine: boolean }

export default function NotesPage() {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const list = useApi<Note[]>(`${base}/notes`);
  const act = useAction();
  const [body, setBody] = useState('');
  const [isPrivate, setPrivate] = useState(true); // notes are private by default; tick off to make public
  const [editing, setEditing] = useState<Note | null>(null);

  async function add() {
    if (!body.trim()) return;
    if (await act.run(() => api(`${base}/notes`, { method: 'POST', body: { body, isPrivate } }))) { setBody(''); setPrivate(true); await list.reload(); }
  }
  async function saveEdit() {
    if (!editing) return;
    if (await act.run(() => api(`${base}/notes/${editing.id}`, { method: 'PATCH', body: { body: editing.body, isPrivate: editing.isPrivate } }))) { setEditing(null); await list.reload(); }
  }
  async function del(n: Note) {
    if (confirm(tr('Delete this note?', 'Supprimer cette note ?')) && await act.run(() => api(`${base}/notes/${n.id}`, { method: 'DELETE' }))) await list.reload();
  }

  return (
    <>
      <h1>{tr('Notes', 'Notes')}</h1>
      <Card title={tr('New note', 'Nouvelle note')}>
        <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={tr('Write a note…', 'Écrire une note…')} />
        <div className="row">
          <label className="check"><input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /> {tr('Private (only me)', 'Privée (moi seul)')}</label>
          <span className="muted">{isPrivate ? '🔒 ' + tr('Only you will see this.', 'Vous seul la verrez.') : '🌍 ' + tr('Visible to everyone in the workspace.', 'Visible par tout le monde.')}</span>
          <button onClick={add} disabled={act.busy || !body.trim()}>{tr('Add note', 'Ajouter')}</button>
        </div>
        <ErrorText error={act.error} />
      </Card>

      {list.data && !list.data.length && <Card><Empty /></Card>}
      {list.data?.map((n) => (
        <Card key={n.id}>
          {editing?.id === n.id ? (
            <>
              <textarea rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
              <div className="row">
                <label className="check"><input type="checkbox" checked={editing.isPrivate} onChange={(e) => setEditing({ ...editing, isPrivate: e.target.checked })} /> {tr('Private', 'Privée')}</label>
                <button onClick={saveEdit} disabled={act.busy}>{tr('Save', 'Enregistrer')}</button>
                <button className="secondary" onClick={() => setEditing(null)}>{tr('Cancel', 'Annuler')}</button>
              </div>
            </>
          ) : (
            <>
              <p className="pre-wrap" style={{ margin: 0 }}>{n.body}</p>
              <div className="row" style={{ marginTop: 8 }}>
                <span className="muted small">{n.isPrivate ? '🔒 ' + tr('Private', 'Privée') : '🌍 ' + tr('Public', 'Publique')} · {n.authorName} · {date(n.createdAt, locale)}</span>
                {n.mine && <><button className="link" onClick={() => setEditing(n)}>✎ {tr('Edit', 'Modifier')}</button><button className="link danger" onClick={() => del(n)}>🗑 {tr('Delete', 'Supprimer')}</button></>}
              </div>
            </>
          )}
        </Card>
      ))}
      <ErrorText error={list.error} />
    </>
  );
}
