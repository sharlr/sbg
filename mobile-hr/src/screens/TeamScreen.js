import React, { useState, useCallback, useMemo } from 'react';
import { View, Text, FlatList, TextInput, TouchableOpacity, RefreshControl, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Avatar, Badge, Loading, Empty } from '../core/ui';
import { C, statusColor } from '../core/theme';
import { FILTERS, STATUS_LABEL } from '../core/teamStatus';
import { api } from '../core/api';
import { errText } from '../core/format';

export default function TeamScreen({ navigation }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => { try { setData((await api.teamStatus()).employees); setErr(''); } catch (e) { setErr(errText(e, t)); } }, [t]);
  useFocusEffect(useCallback(() => { load(); const id = setInterval(load, 30000); return () => clearInterval(id); }, [load]));

  const rows = useMemo(() => {
    const f = FILTERS.find((x) => x.key === filter) || FILTERS[0];
    const s = q.trim().toLowerCase();
    return (data || []).filter((e) => f.match(e.status))
      .filter((e) => !s || [e.name, e.department, e.branch].some((v) => String(v || '').toLowerCase().includes(s)));
  }, [data, filter, q]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ padding: 12 }}>
        <TextInput value={q} onChangeText={setQ} placeholder={t('Search name, department or branch')} placeholderTextColor={C.muted}
          style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 }} />
        <FlatList horizontal showsHorizontalScrollIndicator={false} data={FILTERS} keyExtractor={(x) => x.key} style={{ marginTop: 10 }}
          renderItem={({ item }) => (
            <TouchableOpacity onPress={() => setFilter(item.key)} style={[st.chip, filter === item.key && st.chipOn]}>
              <Text style={{ color: filter === item.key ? '#fff' : C.text2, fontWeight: '700', fontSize: 12 }}>{item.label()}</Text>
            </TouchableOpacity>
          )} />
      </View>
      {!data ? <Loading /> : (
        <FlatList data={rows} keyExtractor={(e) => e.id} contentContainerStyle={{ padding: 12, paddingTop: 0 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          ListEmptyComponent={<Empty>{err || t('No one to show')}</Empty>}
          renderItem={({ item }) => (
            <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Employee', { id: item.id, name: item.name })} style={st.row}>
              <Avatar name={item.name} dot={statusColor(item.status)} />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={{ fontWeight: '700', color: C.text }}>{item.name}</Text>
                <Text style={{ color: C.muted, fontSize: 12 }}>
                  {[item.department, item.checkInAt && new Date(item.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), `${item.visitsToday} ${t('visits') || 'visits'}`].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Badge text={STATUS_LABEL(item.status)} color={statusColor(item.status)} />
                {item.battery != null && <Text style={{ fontSize: 11, color: item.battery <= 20 ? C.red : C.muted }}>🔋 {item.battery}%</Text>}
              </View>
            </TouchableOpacity>
          )} />
      )}
    </View>
  );
}

const st = StyleSheet.create({
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, marginRight: 8 },
  chipOn: { backgroundColor: C.primary, borderColor: C.primary },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, borderRadius: 14, padding: 12, marginBottom: 10 },
});
