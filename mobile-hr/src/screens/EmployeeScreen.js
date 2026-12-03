import React, { useState, useCallback } from 'react';
import { View, Text, ScrollView, Linking, RefreshControl } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Card, Row, Badge, Button, Avatar, Loading, KPI } from '../core/ui';
import { C, statusColor, initials } from '../core/theme';
import { STATUS_LABEL } from '../core/teamStatus';
import LeafletMap from '../core/LeafletMap';
import { api } from '../core/api';
import { hhmm, km, duration, minutesBetween, isoDay, errText } from '../core/format';

export default function EmployeeScreen({ route, navigation }) {
  const { t } = useTranslation();
  const { id, name } = route.params;
  const [live, setLive] = useState(null);
  const [day, setDay] = useState(null);
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try { const [l, r] = await Promise.all([api.liveStatus(id), api.route(id, isoDay())]); setLive(l); setDay(r); setErr(''); }
    catch (e) { setErr(errText(e, t)); }
  }, [id, t]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const route_ = (day?.pings || []).map((p) => [Number(p.latitude), Number(p.longitude)]);
  const markers = [
    ...(day?.visits || []).filter((v) => v.latitude != null).map((v, i) => ({ lat: Number(v.latitude), lng: Number(v.longitude), color: C.blue, text: String(i + 1), label: `${v.client} · ${hhmm(v.checkInAt)}` })),
    ...(live?.latitude != null ? [{ lat: Number(live.latitude), lng: Number(live.longitude), color: statusColor(live.status), text: initials(name) }] : []),
  ];
  const worked = minutesBetween(live?.checkInAt, live?.checkOutAt || new Date());

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 14 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Card>
        <Row>
          <Avatar name={name} size={48} dot={live && statusColor(live.status)} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.text }}>{name}</Text>
            <Text style={{ color: C.muted, fontSize: 12 }}>{[live?.designation, live?.code].filter(Boolean).join(' · ')}</Text>
          </View>
          {live && <Badge text={STATUS_LABEL(live.status)} color={statusColor(live.status)} />}
        </Row>
      </Card>

      {!live ? <Loading /> : (
        <>
          {!!err && <Text style={{ color: C.red, marginTop: 8 }}>{err}</Text>}
          <Row style={{ marginTop: 12 }}>
            <KPI label={t('Distance today')} value={km(day?.km)} color={C.primary} />
            <KPI label={t('Time worked')} value={duration(worked)} color={C.accent} />
            <KPI label={t('Visits today')} value={live.visitsToday ?? 0} color={C.green} />
          </Row>

          <Text style={{ fontWeight: '800', color: C.text, marginTop: 16, marginBottom: 8 }}>{t("Today's route")}</Text>
          <Card style={{ padding: 0, overflow: 'hidden', height: 300 }}>
            <LeafletMap route={route_} trail={route_} markers={markers} fit style={{ flex: 1 }} />
          </Card>

          <Card style={{ marginTop: 12 }}>
            <Line label={t('Shift start')} value={hhmm(live.checkInAt)} />
            <Line label={t('Shift end')} value={live.checkOutAt ? hhmm(live.checkOutAt) : t('Active')} />
            <Line label="GPS" value={live.gpsOn === false ? t('GPS off') : (live.network || '—')} />
            <Line label={t('Battery') || 'Battery'} value={live.battery != null ? `${live.battery}%` : '—'} />
            <Line label={t('Department')} value={live.department || '—'} />
            <Line label={t('Branch')} value={live.branch || '—'} />
          </Card>

          {(day?.visits || []).length > 0 && (
            <>
              <Text style={{ fontWeight: '800', color: C.text, marginTop: 16, marginBottom: 8 }}>{t("Today's visits")}</Text>
              {day.visits.map((v) => (
                <Card key={v.id} style={{ marginBottom: 8 }}>
                  <Text style={{ fontWeight: '700', color: C.text }}>{v.client}</Text>
                  <Text style={{ color: C.muted, fontSize: 12 }}>{hhmm(v.checkInAt)}{v.checkOutAt ? `–${hhmm(v.checkOutAt)}` : ''}{v.site ? ` · ${v.site}` : ''}</Text>
                </Card>
              ))}
            </>
          )}

          <Row style={{ marginTop: 14, gap: 10 }}>
            {!!live.phone && <Button title={`📞 ${t('Call')}`} onPress={() => Linking.openURL(`tel:${live.phone}`)} style={{ flex: 1 }} />}
            <Button title={t('Journey')} kind="ghost" onPress={() => navigation.navigate('Main', { screen: 'Journey', params: { id, name } })} style={{ flex: 1 }} />
          </Row>
          <View style={{ height: 24 }} />
        </>
      )}
    </ScrollView>
  );
}

const Line = ({ label, value }) => (
  <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: C.border }}>
    <Text style={{ color: C.muted }}>{label}</Text>
    <Text style={{ color: C.text, fontWeight: '600' }}>{value}</Text>
  </View>
);
