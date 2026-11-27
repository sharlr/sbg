'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { downloadCsv } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

/** Loads data from the API and exposes {data, error, loading, reload}. */
export function useApi<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

/** Runs an action, reporting failures; returns the result or undefined. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError('');
    try {
      return await fn();
    } catch (e: any) {
      setError(e.message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && <div className="card-head">{title && <h2>{title}</h2>}<div className="row">{actions}</div></div>}
      {children}
    </section>
  );
}

export function ErrorText({ error }: { error?: string }) {
  return error ? <p className="error" role="alert">{error}</p> : null;
}

export function Badge({ value }: { value?: string | null }) {
  return value ? <span className={`badge ${value}`}>{value.replace(/_/g, ' ')}</span> : <span className="muted">—</span>;
}

export function Modal({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="card-head"><h2>{title}</h2><button className="link" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

/** Reference picker: loads {id,label} options from an API path. */
export function RefSelect({ path, name, value, onChange, required, placeholder, disabled }: {
  path: string; name?: string; value?: string | null; onChange?: (v: string) => void; required?: boolean; placeholder?: string; disabled?: boolean;
}) {
  const { data } = useApi<{ id: string; label: string }[]>(path);
  const { tr } = useI18n();
  return (
    <select name={name} value={value ?? ''} onChange={(e) => onChange?.(e.target.value)} required={required} disabled={disabled}>
      <option value="">{placeholder ?? tr('— select —', '— choisir —')}</option>
      {data?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
}

export function useOptionsMap(path: string | null) {
  const { data } = useApi<{ id: string; label: string }[]>(path);
  return new Map((data ?? []).map((o) => [o.id, o.label]));
}

export function CsvButton({ name, headers, rows }: { name: string; headers: string[]; rows: unknown[][] }) {
  const { tr } = useI18n();
  return <button className="secondary" type="button" onClick={() => downloadCsv(name, headers, rows)}>{tr('Export CSV', 'Exporter CSV')}</button>;
}

export function PrintButton() {
  const { tr } = useI18n();
  return <button className="secondary no-print" type="button" onClick={() => window.print()}>{tr('Print / PDF', 'Imprimer / PDF')}</button>;
}

export function Empty({ children }: { children?: ReactNode }) {
  const { tr } = useI18n();
  return <p className="muted">{children ?? tr('Nothing here yet.', 'Rien pour le moment.')}</p>;
}
