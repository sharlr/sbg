import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, FlatList, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { C } from '../core/theme';
import { api } from '../core/api';
import { hhmm, errText } from '../core/format';

export default function ChatThreadScreen({ route, navigation }) {
  const { t } = useTranslation();
  const { threadId, name } = route.params || {};
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef(null);
  const seen = useRef(new Set());

  useEffect(() => { navigation.setOptions({ title: name || t('Messages') }); }, [name]);

  const merge = useCallback((incoming) => {
    const add = incoming.filter((m) => !seen.current.has(m.id));
    if (!add.length) return;
    add.forEach((m) => seen.current.add(m.id));
    setMessages((prev) => [...prev, ...add].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)));
  }, []);

  const poll = useCallback(async () => {
    try {
      const last = messages.length ? messages[messages.length - 1].createdAt : null;
      const d = await api.chatMessages(threadId, last || undefined);
      if (d.peer?.name && !name) navigation.setOptions({ title: d.peer.name });
      merge(d.messages || []); setErr('');
    } catch (e) { setErr(errText(e, t)); }
  }, [threadId, messages, merge, name]);

  useEffect(() => {
    let alive = true;
    (async () => { try { const d = await api.chatMessages(threadId); if (alive) merge(d.messages || []); } catch (e) { setErr(errText(e, t)); } })();
    const id = setInterval(poll, 4000);
    return () => { alive = false; clearInterval(id); };
  }, [threadId, poll]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try { const m = await api.chatSend(threadId, body); merge([m]); setText(''); }
    catch (e) { setErr(errText(e, t)); } finally { setSending(false); }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      {!!err && <Text style={{ color: C.red, padding: 8 }}>{err}</Text>}
      <FlatList ref={listRef} data={messages} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: 12, gap: 6 }}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
        ListEmptyComponent={<Text style={{ color: C.muted, textAlign: 'center', marginTop: 24 }}>{t('No messages yet — say hello.')}</Text>}
        renderItem={({ item }) => (
          <View style={[st.bubble, item.mine ? st.mine : st.theirs]}>
            <Text style={{ color: item.mine ? '#fff' : C.text }}>{item.body}</Text>
            <Text style={{ fontSize: 10, color: item.mine ? '#dbeafe' : C.muted, textAlign: 'right', marginTop: 2 }}>{hhmm(item.createdAt)}</Text>
          </View>
        )} />
      <View style={st.composer}>
        <TextInput value={text} onChangeText={setText} placeholder={t('Type a message…')} placeholderTextColor={C.muted} maxLength={4000} multiline style={st.input} />
        <TouchableOpacity onPress={send} disabled={sending || !text.trim()} style={[st.send, (sending || !text.trim()) && { opacity: 0.5 }]}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>{t('Send')}</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  bubble: { maxWidth: '78%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  mine: { alignSelf: 'flex-end', backgroundColor: C.blue },
  theirs: { alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: 1, borderColor: C.border },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: '#fff' },
  input: { flex: 1, maxHeight: 120, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, color: C.text },
  send: { backgroundColor: C.primary, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 10 },
});
