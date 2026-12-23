import React, { useState, useCallback } from 'react';
import { View, Text, ScrollView, TouchableOpacity, RefreshControl, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Card, Row, KPI, Loading } from '../core/ui';
import { C } from '../core/theme';
import { api } from '../core/api';
import { isoDay, errText } from '../core/format';

const money = (v) => `${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const Chip = ({ on, onPress, children }) => (
  <TouchableOpacity onPress={onPress} style={[st.chip, on && st.chipOn]}><Text style={{ color: on ? '#fff' : C.text2, fontWeight: '700', fontSize: 12 }}>{children}</Text></TouchableOpacity>
);

export default function FinanceScreen() {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useState('pl'); // pl | bs
  const [range, setRange] = useState('ytd'); // mtd | ytd (P&L)
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const fr = i18n.language === 'fr';

  const load = useCallback(async () => {
    setData(null); setErr('');
    try {
      const now = new Date();
      const today = isoDay();
      if (mode === 'pl') {
        const from = isoDay(range === 'mtd' ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getFullYear(), 0, 1));
        setData(await api.report('profit-loss', { from, to: today }));
      } else {
        setData(await api.report('balance-sheet', { asOf: today }));
      }
    } catch (e) { setErr(errText(e, t)); }
  }, [mode, range, t]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const tot = data?.totals || {};
  const label = (c) => (fr ? c.label[1] : c.label[0]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 14 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Row style={{ marginBottom: 10 }}>
        <Chip on={mode === 'pl'} onPress={() => setMode('pl')}>{t('Profit & Loss')}</Chip>
        <Chip on={mode === 'bs'} onPress={() => setMode('bs')}>{t('Balance sheet')}</Chip>
      </Row>
      {mode === 'pl' && (
        <Row style={{ marginBottom: 12 }}>
          <Chip on={range === 'mtd'} onPress={() => setRange('mtd')}>{t('MTD')}</Chip>
          <Chip on={range === 'ytd'} onPress={() => setRange('ytd')}>{t('YTD')}</Chip>
        </Row>
      )}

      {!data ? (err ? <Text style={{ color: C.red }}>{err}</Text> : <Loading />) : (
        <>
          {mode === 'pl' ? (
            <>
              <Row style={{ marginBottom: 10 }}>
                <KPI label={t('Revenue')} value={money(tot.revenue)} color={C.green} />
                <KPI label={t('Expenses')} value={money(tot.expenses)} color={C.red} />
              </Row>
              <Row style={{ marginBottom: 12 }}>
                <KPI label={t('Gross profit')} value={money(tot.grossProfit)} color={C.primary} />
                <KPI label={t('Net profit')} value={money(tot.netProfit)} color={Number(tot.netProfit) >= 0 ? C.green : C.red} />
              </Row>
            </>
          ) : (
            <>
              <Row style={{ marginBottom: 10 }}>
                <KPI label={t('Assets')} value={money(tot.assets)} color={C.primary} />
                <KPI label={t('Liab. + Equity')} value={money(tot.liabilitiesAndEquity)} color={C.slate} />
              </Row>
              {Number(tot.difference) !== 0 && <Text style={{ color: C.red, marginBottom: 8 }}>{t('Out of balance')}: {money(tot.difference)}</Text>}
            </>
          )}

          <Card>
            <Text style={{ fontWeight: '800', color: C.text, marginBottom: 6 }}>{fr ? data.title[1] : data.title[0]}</Text>
            {(data.rows || []).map((r, i) => (
              <View key={i} style={st.tr}>
                <Text style={{ width: 54, color: C.muted, fontSize: 12 }}>{r.code}</Text>
                <Text style={{ flex: 1, color: C.text }} numberOfLines={1}>{r.name}{r.section || r.type ? '' : ''}</Text>
                <Text style={{ fontVariant: ['tabular-nums'], color: C.text, fontWeight: '600' }}>{money(r.amount)}</Text>
              </View>
            ))}
            {(data.rows || []).length === 0 && <Text style={{ color: C.muted }}>{t('No data for this period.')}</Text>}
          </Card>
          {data.note && <Text style={{ color: C.muted, fontSize: 12, marginTop: 10 }}>{fr ? data.note[1] : data.note[0]}</Text>}
          <View style={{ height: 24 }} />
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, marginRight: 8 },
  chipOn: { backgroundColor: C.primary, borderColor: C.primary },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5, gap: 8 },
});
