import React, { useState, useCallback } from 'react';
import { View, Text, FlatList, TouchableOpacity, RefreshControl, Alert as RNAlert } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Badge, Loading, Empty, Row } from '../core/ui';
import { C } from '../core/theme';
import { ago } from '../core/format';
import { api } from '../core/api';

const TYPE_COLOR = { GPS_OFF: C.red, LOW_BATTERY: C.amber, GEOFENCE: C.accent, NO_ACTIVITY: C.slate, LATE_CHECK_IN: C.blue, EARLY_CHECK_OUT: C.blue, NO_CHECK_OUT: C.red };

export default function AlertsScreen() {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [unreadOnly, setUnreadOnly] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => { setData(await api.alerts({ unread_only: unreadOnly ? 1 : '', limit: 100 })); }, [unreadOnly]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function markAll() {
    RNAlert.alert(t('Mark all read'), '', [{ text: 'Cancel', style: 'cancel' }, { text: 'OK', onPress: async () => { await api.markAllRead(); load(); } }]);
  }
  async function open(a) { if (!a.read) { await api.markRead(a.id); load(); } }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Row style={{ justifyContent: 'space-between', padding: 12 }}>
        <TouchableOpacity onPress={() => setUnreadOnly((v) => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 18, height: 18, borderRadius: 5, borderWidth: 2, borderColor: C.primary, backgroundColor: unreadOnly ? C.primary : '#fff' }} />
          <Text style={{ color: C.text2 }}>{t('Unread only')}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={markAll}><Text style={{ color: C.primary, fontWeight: '700' }}>{t('Mark all read')}</Text></TouchableOpacity>
      </Row>
      {!data ? <Loading /> : (
        <FlatList data={data} keyExtractor={(a, i) => a.id || String(i)} contentContainerStyle={{ padding: 12, paddingTop: 0 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          ListEmptyComponent={<Empty>{t('No alerts')}</Empty>}
          renderItem={({ item }) => (
            <TouchableOpacity activeOpacity={0.8} onPress={() => open(item)}
              style={{ flexDirection: 'row', backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, borderRadius: 12, marginBottom: 10, overflow: 'hidden' }}>
              <View style={{ width: 5, backgroundColor: TYPE_COLOR[item.type] || C.slate }} />
              <View style={{ flex: 1, padding: 12 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Badge text={(item.type || '').replace(/_/g, ' ')} color={TYPE_COLOR[item.type] || C.slate} />
                  {!item.read && <Badge text={t('Unread')} color={C.primary} />}
                </Row>
                <Text style={{ color: C.text, marginTop: 6 }}>{item.message || item.employee}</Text>
                <Text style={{ color: C.muted, fontSize: 11, marginTop: 4 }}>{item.employee ? `${item.employee} · ` : ''}{ago(item.createdAt || item.at)}{item.battery != null ? ` · 🔋 ${item.battery}%` : ''}</Text>
              </View>
            </TouchableOpacity>
          )} />
      )}
    </View>
  );
}
