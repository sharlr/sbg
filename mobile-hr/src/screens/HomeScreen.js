import React, { useState, useCallback } from 'react';
import { View, Text, ScrollView, RefreshControl } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Card, KPI, Row, Loading, Empty } from '../core/ui';
import { C, statusColor } from '../core/theme';
import { IS_ON_SHIFT, STATUS_LABEL } from '../core/teamStatus';
import { initials } from '../core/theme';
import LeafletMap from '../core/LeafletMap';
import { api } from '../core/api';
import { S } from '../core/session';
import { errText } from '../core/format';

export default function HomeScreen({ navigation }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try { setData(await api.teamStatus()); setErr(''); } catch (e) { setErr(errText(e, t)); }
  }, [t]);

  useFocusEffect(useCallback(() => {
    load();
    const id = setInterval(load, 30000);
    return () => clearInterval(id);
  }, [load]));

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const sum = data?.summary;
  const onShift = (data?.employees || []).filter((e) => IS_ON_SHIFT(e.status) && e.latitude != null);
  const markers = onShift.map((e) => ({ lat: Number(e.latitude), lng: Number(e.longitude), color: statusColor(e.status), text: initials(e.name), label: `${e.name} · ${STATUS_LABEL(e.status)}` }));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 14 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      <Text style={{ fontSize: 22, fontWeight: '800', color: C.text, marginBottom: 2 }}>{S.company?.name || 'SBG'}</Text>
      <Text style={{ color: C.muted, marginBottom: 12 }}>{t('Hello,')} {String(S.user?.name || '').split(' ')[0]}</Text>
      {!data ? <Loading /> : (
        <>
          {!!err && <Text style={{ color: C.red, marginBottom: 8 }}>{err}</Text>}
          <Row style={{ marginBottom: 10 }}>
            <KPI label={t('On shift')} value={sum?.onShift ?? 0} color={C.green} onPress={() => navigation.navigate('Team')} />
            <KPI label={t('Not checked in')} value={sum?.notCheckedIn ?? 0} color={C.slate} onPress={() => navigation.navigate('Team')} />
          </Row>
          <Row style={{ marginBottom: 12 }}>
            <KPI label={t('GPS off')} value={sum?.gpsOff ?? 0} color={C.red} onPress={() => navigation.navigate('Team')} />
            <KPI label={t('Visits today')} value={sum?.visitsToday ?? 0} color={C.primary} />
          </Row>
          <Card style={{ padding: 0, overflow: 'hidden', height: 320 }}>
            {markers.length ? <LeafletMap markers={markers} fit style={{ flex: 1 }} /> : <Empty>{t('No one on shift right now') || 'No one on shift'}</Empty>}
          </Card>
        </>
      )}
    </ScrollView>
  );
}
