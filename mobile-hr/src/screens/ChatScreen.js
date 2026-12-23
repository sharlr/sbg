import React, { useState, useCallback, useMemo } from 'react';
import { View, Text, FlatList, TouchableOpacity, RefreshControl, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Avatar, Loading, Empty } from '../core/ui';
import { C } from '../core/theme';
import { api } from '../core/api';
import { ago, errText } from '../core/format';

export default function ChatScreen({ navigation }) {
  const { t } = useTranslation();
  const [threads, setThreads] = useState(null);
  const [contacts, setContacts] = useState([]);
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try { setThreads(await api.chatThreads()); setErr(''); } catch (e) { setErr(errText(e, t)); setThreads((p) => p ?? []); }
  }, [t]);

  useFocusEffect(useCallback(() => {
    load(); api.chatContacts().then(setContacts).catch(() => {});
    const id = setInterval(load, 15000); return () => clearInterval(id);
  }, [load]));

  const openPeerIds = useMemo(() => new Set((threads || []).map((x) => x.peer?.userId).filter(Boolean)), [threads]);
  const fresh = contacts.filter((c) => !openPeerIds.has(c.userId));

  async function startWith(c) {
    try { const { id } = await api.chatOpen(c.userId); navigation.navigate('ChatThread', { threadId: id, name: c.name }); }
    catch (e) { setErr(errText(e, t)); }
  }

  const data = useMemo(() => {
    const items = (threads || []).map((th) => ({ type: 'thread', ...th }));
    if (fresh.length) { items.push({ type: 'header' }); fresh.forEach((c) => items.push({ type: 'contact', ...c })); }
    return items;
  }, [threads, fresh]);

  if (threads == null) return <Loading />;

  return (
    <FlatList style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 12 }}
      data={data} keyExtractor={(x, i) => (x.id || x.userId || 'h') + i}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      ListEmptyComponent={<Empty>{err || t('No conversations yet.')}</Empty>}
      renderItem={({ item }) => {
        if (item.type === 'header') return <Text style={st.sec}>{t('Start a chat')}</Text>;
        if (item.type === 'contact') return (
          <TouchableOpacity activeOpacity={0.8} onPress={() => startWith(item)} style={st.row}>
            <Avatar name={item.name} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={{ fontWeight: '700', color: C.text }}>{item.name}</Text>
              {!!item.designation && <Text style={{ color: C.muted, fontSize: 12 }}>{item.designation}</Text>}
            </View>
          </TouchableOpacity>
        );
        return (
          <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('ChatThread', { threadId: item.id, name: item.peer?.name || '' })} style={st.row}>
            <Avatar name={item.peer?.name || '?'} dot={item.unread ? C.green : undefined} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={{ fontWeight: item.unread ? '800' : '700', color: C.text }}>{item.peer?.name || t('Unknown')}</Text>
              {!!item.lastMessage && <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>{item.lastMessage.mine ? `${t('You')}: ` : ''}{item.lastMessage.body}</Text>}
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              {!!item.lastMessage && <Text style={{ color: C.muted, fontSize: 11 }}>{ago(item.lastMessage.createdAt)}</Text>}
              {item.unread > 0 && <View style={st.badge}><Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{item.unread}</Text></View>}
            </View>
          </TouchableOpacity>
        );
      }} />
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, borderRadius: 14, padding: 12, marginBottom: 10 },
  sec: { fontWeight: '800', color: C.text2, marginVertical: 8, fontSize: 13, textTransform: 'uppercase' },
  badge: { backgroundColor: C.blue, borderRadius: 11, minWidth: 22, paddingHorizontal: 6, paddingVertical: 1, alignItems: 'center' },
});
