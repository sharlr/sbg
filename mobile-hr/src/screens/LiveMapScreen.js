import React, { useState, useCallback, useRef } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Card, Loading, Empty, Avatar, Badge } from '../core/ui';
import { C, statusColor, initials } from '../core/theme';
import { STATUS_LABEL } from '../core/teamStatus';
import LeafletMap from '../core/LeafletMap';
import { api } from '../core/api';
import { ago, errText } from '../core/format';

// Live positions of every active employee, from the same team-status feed the rest of the app uses.
export default function LiveMapScreen({ navigation }) {
  const { t } = useTranslation();
  const [emps, setEmps] = useState(null);
  const [err, setErr] = useState('');
  const fitted = useRef(false); // fit the map to everyone once; later polls must not snap it back

  const load = useCallback(async () => {
    try { setEmps((await api.teamStatus()).employees); setErr(''); } catch (e) { setErr(errText(e, t)); }
  }, [t]);
  useFocusEffect(useCallback(() => { fitted.current = false; load(); const id = setInterval(load, 25000); return () => clearInterval(id); }, [load]));

  const located = (emps || []).filter((e) => e.latitude != null && e.longitude != null);
  const markers = located.map((e) => ({
    lat: Number(e.latitude), lng: Number(e.longitude), color: statusColor(e.status), text: initials(e.name),
    label: `${e.name} · ${STATUS_LABEL(e.status)} · ${ago(e.lastSeenAt)}`,
  }));
  const fit = fitted.current ? undefined : (markers.length ? true : undefined);
  if (markers.length && !fitted.current) fitted.current = true;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ height: 320, margin: 12, borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: C.border }}>
        <LeafletMap markers={markers} fit={fit} style={{ flex: 1 }} />
      </View>
      {!emps ? <Loading /> : (
        <FlatList data={located} keyExtractor={(e) => e.id} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}
          ListHeaderComponent={<Text style={{ fontWeight: '800', color: C.text, marginBottom: 6 }}>{t('Located staff')} ({located.length})</Text>}
          ListEmptyComponent={<Empty>{err || t('No located staff')}</Empty>}
          renderItem={({ item }) => (
            <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Employee', { id: item.id, name: item.name })} style={st.row}>
              <Avatar name={item.name} dot={statusColor(item.status)} />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={{ fontWeight: '700', color: C.text }}>{item.name}</Text>
                <Text style={{ color: C.muted, fontSize: 12 }}>{t('Last seen')} {ago(item.lastSeenAt)}{item.network ? ` · ${item.network}` : ''}</Text>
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
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, borderRadius: 14, padding: 12, marginBottom: 10 },
});
