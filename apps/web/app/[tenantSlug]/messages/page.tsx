'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

interface Contact { userId: string; name: string; designation: string | null }
interface Thread { id: string; peer: { userId: string; name: string } | null; lastMessage: { body: string; createdAt: string; mine: boolean } | null; unread: number }
interface Msg { id: string; body: string; createdAt: string; mine: boolean }
interface ThreadData { peer: { userId: string; name: string } | null; messages: Msg[] }

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

export default function MessagesPage() {
  const { base } = useTenant();
  const { tr } = useI18n();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [data, setData] = useState<ThreadData | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;

  const loadThreads = () => api<Thread[]>(`${base}/chat/threads`).then(setThreads).catch((e) => setError(e.message));
  const loadMessages = (id: string) => api<ThreadData>(`${base}/chat/threads/${id}/messages`).then((d) => { if (activeRef.current === id) setData(d); }).catch((e) => setError(e.message));

  // Conversation list: load now, then poll.
  useEffect(() => { void loadThreads(); api<Contact[]>(`${base}/chat/contacts`).then(setContacts).catch(() => undefined);
    const t = setInterval(loadThreads, 20_000); return () => clearInterval(t); }, [base]);

  // Open thread: load and poll every 4s. Reloading the conversation list too keeps unread/last-message fresh.
  useEffect(() => {
    if (!activeId) { setData(null); return; }
    void loadMessages(activeId);
    const t = setInterval(() => { void loadMessages(activeId); void loadThreads(); }, 4_000);
    return () => clearInterval(t);
  }, [activeId, base]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [data?.messages.length]);

  async function openWith(userId: string) {
    setError('');
    try { const { id } = await api<{ id: string }>(`${base}/chat/threads`, { method: 'POST', body: { userId } }); setActiveId(id); void loadThreads(); }
    catch (e: any) { setError(e.message); }
  }

  async function send() {
    const body = text.trim();
    if (!body || !activeId || sending) return;
    setSending(true);
    try {
      const msg = await api<Msg>(`${base}/chat/threads/${activeId}/messages`, { method: 'POST', body: { body } });
      setData((d) => (d ? { ...d, messages: [...d.messages, msg] } : d));
      setText(''); void loadThreads();
    } catch (e: any) { setError(e.message); } finally { setSending(false); }
  }

  // Contacts without an existing conversation (so the list doesn't duplicate open threads).
  const openPeerIds = useMemo(() => new Set(threads.map((t) => t.peer?.userId).filter(Boolean)), [threads]);
  const freshContacts = contacts.filter((c) => !openPeerIds.has(c.userId));

  return (
    <>
      <div className="page-head"><h1>{tr('Messages', 'Messages')}</h1></div>
      <ErrorText error={error} />
      <div style={{ display: 'grid', gridTemplateColumns: '300px 1fr', gap: 16, alignItems: 'start' }}>
        <Card>
          <h3 style={{ marginTop: 0 }}>{tr('Conversations', 'Conversations')}</h3>
          {threads.length === 0 && <p className="muted">{tr('No conversations yet.', 'Aucune conversation.')}</p>}
          {threads.map((t) => (
            <button key={t.id} onClick={() => setActiveId(t.id)}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', marginBottom: 4, border: 0, borderRadius: 8, cursor: 'pointer',
                background: activeId === t.id ? 'var(--accent-soft, #eef2ff)' : 'transparent' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: t.unread ? 700 : 500 }}>
                <span>{t.peer?.name ?? tr('Unknown', 'Inconnu')}</span>
                {t.unread > 0 && <span style={{ background: '#2563eb', color: '#fff', borderRadius: 10, padding: '0 7px', fontSize: 12 }}>{t.unread}</span>}
              </div>
              {t.lastMessage && <div className="muted" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.lastMessage.mine ? tr('You: ', 'Vous : ') : ''}{t.lastMessage.body}</div>}
            </button>
          ))}
          {freshContacts.length > 0 && <>
            <h3>{tr('Start a chat', 'Démarrer une discussion')}</h3>
            {freshContacts.map((c) => (
              <button key={c.userId} onClick={() => openWith(c.userId)}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', marginBottom: 2, border: 0, background: 'transparent', cursor: 'pointer' }}>
                {c.name}{c.designation ? <span className="muted" style={{ fontSize: 12 }}> · {c.designation}</span> : ''}
              </button>
            ))}
          </>}
        </Card>

        <Card>
          {!activeId && <p className="muted">{tr('Select a conversation, or start a new one.', 'Choisissez une conversation ou démarrez-en une.')}</p>}
          {activeId && data && (
            <div style={{ display: 'flex', flexDirection: 'column', height: '70vh' }}>
              <h3 style={{ marginTop: 0 }}>{data.peer?.name ?? ''}</h3>
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: '4px 2px' }}>
                {data.messages.length === 0 && <p className="muted">{tr('No messages yet — say hello.', 'Aucun message — dites bonjour.')}</p>}
                {data.messages.map((m) => (
                  <div key={m.id} style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '75%', background: m.mine ? '#2563eb' : 'var(--card-alt, #f1f5f9)',
                    color: m.mine ? '#fff' : 'inherit', borderRadius: 12, padding: '6px 10px' }}>
                    <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.body}</div>
                    <div style={{ fontSize: 10, opacity: 0.7, textAlign: 'right' }}>{hhmm(m.createdAt)}</div>
                  </div>
                ))}
                <div ref={endRef} />
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <input style={{ flex: 1 }} value={text} maxLength={4000} placeholder={tr('Type a message…', 'Écrivez un message…')}
                  onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
                <button onClick={() => void send()} disabled={sending || !text.trim()}>{tr('Send', 'Envoyer')}</button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
