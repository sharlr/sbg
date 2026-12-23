import React, { useState, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, TouchableOpacity, RefreshControl, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Card, Row, KPI, Loading } from '../core/ui';
import { C } from '../core/theme';
import { api } from '../core/api';
import { isoDay, errText } from '../core/format';

const Chip = ({ on, onPress, children }) => (
  <TouchableOpacity onPress={onPress} style={[st.chip, on && st.chipOn]}><Text style={{ color: on ? '#fff' : C.text2, fontWeight: '700', fontSize: 12 }}>{children}</Text></TouchableOpacity>
);
const h1 = (m) => Math.round((m / 60) * 10) / 10;

export default function ClientsScreen() {
  const { t } = useTranslation();
  const [range, setRange] = useState('mtd'); // today | mtd | ytd
  const [visits, setVisits] = useState(null);
  const [openWO, setOpenWO] = useState(null);
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setVisits(null); setErr('');
    try {
      const now = new Date();
      const today = isoDay();
      const from = isoDay(range === 'today' ? now : range === 'mtd' ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getFullYear(), 0, 1));
      const [rep, dash] = await Promise.all([api.report('visits', { from, to: today }), api.dashboard(today, today).catch(() => null)]);
      setVisits(rep.rows || []);
      setOpenWO(dash?.operational?.openWorkOrders ?? null);
    } catch (e) { setErr(errText(e, t)); }
  }, [range, t]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Aggregate visits per client: count + hours (in-progress visits have null minutes → 0).
  const perClient = useMemo(() => {
    const m = new Map();
    for (const v of visits || []) {
      const r = m.get(v.client) || { client: v.client, visits: 0, minutes: 0 };
      r.visits += 1; r.minutes += v.minutes || 0;
      m.set(v.client, r);
    }
    return [...m.values()].sort((a, b) => b.visits - a.visits);
  }, [visits]);

  const totalVisits = perClient.reduce((s, r) => s + r.visits, 0);
  const totalHours = h1(perClient.reduce((s, r) => s + r.minutes, 0));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 14 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Row style={{ marginBottom: 12 }}>
        <Chip on={range === 'today'} onPress={() => setRange('today')}>{t('Today')}</Chip>
        <Chip on={range === 'mtd'} onPress={() => setRange('mtd')}>{t('MTD')}</Chip>
        <Chip on={range === 'ytd'} onPress={() => setRange('ytd')}>{t('YTD')}</Chip>
      </Row>

      {visits == null ? (err ? <Text style={{ color: C.red }}>{err}</Text> : <Loading />) : (
        <>
          <Row style={{ marginBottom: 12 }}>
            <KPI label={t('Visits')} value={totalVisits} color={C.primary} />
            <KPI label={t('Hours')} value={totalHours} color={C.green} />
            <KPI label={t('Open claims')} value={openWO ?? '—'} color={C.accent} />
          </Row>
          <Text style={{ color: C.muted, fontSize: 12, marginBottom: 10 }}>{t('“Claims” = open work orders (service requests).')}</Text>

          <Card>
            <Text style={{ fontWeight: '800', color: C.text, marginBottom: 6 }}>{t('By client')}</Text>
            <View style={[st.tr, { borderBottomWidth: 1, borderBottomColor: C.border, paddingBottom: 6 }]}>
              <Text style={{ flex: 1, color: C.muted, fontWeight: '700', fontSize: 12 }}>{t('Client')}</Text>
              <Text style={[st.n, st.th]}>{t('Visits')}</Text>
              <Text style={[st.n, st.th]}>{t('Hours')}</Text>
            </View>
            {perClient.map((r, i) => (
              <View key={i} style={st.tr}>
                <Text style={{ flex: 1, color: C.text }} numberOfLines={1}>{r.client}</Text>
                <Text style={st.n}>{r.visits}</Text>
                <Text style={st.n}>{h1(r.minutes)}</Text>
              </View>
            ))}
            {perClient.length === 0 && <Text style={{ color: C.muted, marginTop: 8 }}>{t('No visits in this period.')}</Text>}
          </Card>
          <View style={{ height: 24 }} />
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, marginRight: 8 },
  chipOn: { backgroundColor: C.primary, borderColor: C.primary },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: 8 },
  n: { width: 56, textAlign: 'right', color: C.text, fontVariant: ['tabular-nums'] },
  th: { color: C.muted, fontWeight: '700', fontSize: 12 },
});
