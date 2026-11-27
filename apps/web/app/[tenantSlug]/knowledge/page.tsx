'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, Empty, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const CATEGORIES = ['NETWORK', 'FIREWALL', 'SERVER', 'WINDOWS', 'LINUX', 'EMAIL', 'BACKUP', 'PRINTER', 'CCTV', 'TELEPHONY', 'SOFTWARE', 'SECURITY', 'OTHER'];

interface Article {
  id: string; title: string; category: string; problem: string | null; solution: string | null; commands: string | null; tags: string | null;
  expertId: string | null; expert: { name: string; phone: string | null; email: string | null } | null;
  author: string | null; editor: string | null; createdAt: string; updatedAt: string;
}

export default function KnowledgePage() {
  return <Suspense><Knowledge /></Suspense>;
}

function Knowledge() {
  const { base, can } = useTenant();
  const { tr, locale } = useI18n();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [category, setCategory] = useState('');
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [editing, setEditing] = useState<Partial<Article> | null>(null);
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const qs = new URLSearchParams({ ...(debounced && { q: debounced }), ...(category && { category }) }).toString();
  const list = useApi<Article[]>(`${base}/knowledge${qs ? `?${qs}` : ''}`);
  const act = useAction();
  const write = can('knowledge.write');
  const a = list.data?.find((x) => x.id === sel) ?? list.data?.[0] ?? null;

  async function remove(x: Article) {
    if (confirm(tr(`Delete “${x.title}”?`, `Supprimer « ${x.title} » ?`)) && await act.run(() => api(`${base}/r/kb-articles/${x.id}`, { method: 'DELETE' }))) { setSel(null); await list.reload(); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{tr('Knowledge library', 'Bibliothèque technique')}</h1><p className="muted">{tr('How-tos, fixes that worked, commands used and who to ask — shared by the team', 'Procédures, solutions qui ont marché, commandes utilisées et qui contacter — partagées par l’équipe')}</p></div>
        {write && <button onClick={() => setEditing({ category: 'OTHER' })}>＋ {tr('New article', 'Nouvel article')}</button>}
      </div>
      <Card>
        <div className="row">
          <label className="grow">{tr('Search', 'Rechercher')}<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('e.g. fortigate vpn, printer offline, robocopy', 'ex. fortigate vpn, imprimante hors ligne, robocopy')} autoFocus /></label>
          <label>{tr('Category', 'Catégorie')}<select value={category} onChange={(e) => setCategory(e.target.value)}><option value="">{tr('All', 'Toutes')}</option>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        </div>
      </Card>
      <ErrorText error={list.error || act.error} />
      {list.data && !list.data.length ? <Card><Empty>{debounced || category ? tr('No article matches.', 'Aucun article ne correspond.') : tr('No articles yet. Share the first how-to!', 'Aucun article. Partagez la première procédure !')}</Empty></Card> : (
        <div className="kb-layout">
          <div className="kb-list">
            {list.data?.map((x) => (
              <button key={x.id} className={`kb-item ${a?.id === x.id ? 'on' : ''}`} onClick={() => setSel(x.id)}>
                <strong>{x.title}</strong>
                <span className="muted small"><Badge value={x.category} /> {x.author ?? ''} · {date(x.updatedAt, locale)}</span>
              </button>
            ))}
          </div>
          {a && (
            <Card>
              <article className="kb-article">
                <div className="row spread">
                  <h2>{a.title}</h2>
                  {write && <div className="row"><button className="secondary" onClick={() => setEditing(a)}>✎ {tr('Edit', 'Modifier')}</button><button className="secondary danger" onClick={() => remove(a)}>🗑</button></div>}
                </div>
                <p className="muted small">
                  <Badge value={a.category} /> {a.tags && a.tags.split(',').map((t) => t.trim()).filter(Boolean).map((t) => <span key={t} className="chip small">{t}</span>)}
                  <br />{tr('Shared by', 'Partagé par')} {a.author ?? '—'} · {date(a.createdAt, locale)}{a.updatedAt !== a.createdAt && a.editor && <> · {tr('updated by', 'mis à jour par')} {a.editor} · {date(a.updatedAt, locale)}</>}
                </p>
                {a.problem && <><h3>{tr('Problem / symptoms', 'Problème / symptômes')}</h3><p className="pre-wrap">{a.problem}</p></>}
                {a.solution && <><h3>{tr('Solution / steps', 'Solution / étapes')}</h3><p className="pre-wrap">{a.solution}</p></>}
                {a.commands && <><h3>{tr('Commands used', 'Commandes utilisées')}</h3><Commands text={a.commands} /></>}
                {a.expert && (
                  <div className="kb-expert">
                    <strong>{tr('Who to ask', 'Personne à contacter')}:</strong> {a.expert.name}
                    {a.expert.phone && <> · <a href={`tel:${a.expert.phone}`}>{a.expert.phone}</a></>}
                    {a.expert.email && <> · <a href={`mailto:${a.expert.email}`}>{a.expert.email}</a></>}
                  </div>
                )}
              </article>
            </Card>
          )}
        </div>
      )}
      {editing && <ArticleForm row={editing} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); setSel(id); void list.reload(); }} />}
    </>
  );
}

function Commands({ text }: { text: string }) {
  const { tr } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <pre className="kb-cmd">
      <button type="button" onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? '✓' : tr('Copy', 'Copier')}</button>
      {text}
    </pre>
  );
}

function ArticleForm({ row, onClose, onSaved }: { row: Partial<Article>; onClose: () => void; onSaved: (id: string) => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const people = useApi<{ id: string; label: string }[]>(`${base}/knowledge/people`);
  const act = useAction();
  const isNew = !row.id;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body = {
      title: f.title, category: f.category, tags: f.tags || null, problem: f.problem || null, solution: f.solution || null, commands: f.commands || null, expertId: f.expertId || null,
    };
    const r = await act.run(() => api<{ id: string }>(isNew ? `${base}/r/kb-articles` : `${base}/r/kb-articles/${row.id}`, { method: isNew ? 'POST' : 'PATCH', body }));
    if (r) onSaved(r.id);
  }
  return (
    <Modal title={isNew ? tr('New article', 'Nouvel article') : tr('Edit article', 'Modifier l’article')} onClose={onClose} wide>
      <form onSubmit={submit}>
        <label>{tr('Title', 'Titre')} *<input name="title" defaultValue={row.title ?? ''} required maxLength={300} placeholder={tr('e.g. How to install a FortiGate firewall', 'ex. Installer un pare-feu FortiGate')} /></label>
        <div className="grid2">
          <label>{tr('Category', 'Catégorie')} *<select name="category" defaultValue={row.category ?? 'OTHER'} required>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
          <label>{tr('Tags (comma separated)', 'Mots-clés (séparés par des virgules)')}<input name="tags" defaultValue={row.tags ?? ''} maxLength={300} placeholder="fortigate, vpn, ipsec" /></label>
        </div>
        <label>{tr('Problem / symptoms', 'Problème / symptômes')}<textarea name="problem" rows={3} defaultValue={row.problem ?? ''} maxLength={20000} /></label>
        <label>{tr('Solution / steps', 'Solution / étapes')}<textarea name="solution" rows={8} defaultValue={row.solution ?? ''} maxLength={20000} placeholder={tr('1. …\n2. …', '1. …\n2. …')} /></label>
        <label>{tr('Commands used', 'Commandes utilisées')}<textarea name="commands" rows={6} className="mono" defaultValue={row.commands ?? ''} maxLength={20000} spellCheck={false} /></label>
        <label>{tr('Who to ask', 'Personne à contacter')}
          <select name="expertId" defaultValue={row.expertId ?? ''}><option value="">—</option>{people.data?.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
        </label>
        <ErrorText error={act.error || people.error} />
        <div className="row"><button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button></div>
      </form>
    </Modal>
  );
}
