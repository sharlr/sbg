import React, { useState, useCallback } from 'react';
import { View, Text, ScrollView, RefreshControl, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Card, Row, KPI, Loading } from '../core/ui';
import { C } from '../core/theme';
import { api } from '../core/api';
import { S } from '../core/session';
import { isoDay, errText } from '../core/format';

const money = (v, cur) => `${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}${cur ? ` ${cur}` : ''}`;

export default function OverviewScreen({ navigation }) {
  const { t } = useTranslation();
  const [d, setD] = useState(null); // { today, mtd, ytd }
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const now = new Date();
      const today = isoDay();
      const monthStart = isoDay(new Date(now.getFullYear(), now.getMonth(), 1));
      const yearStart = isoDay(new Date(now.getFullYear(), 0, 1));
      const [tday, mtd, ytd, att] = await Promise.all([
        api.dashboard(today, today), api.dashboard(monthStart, today), api.dashboard(yearStart, today),
        api.attendanceOverview().catch(() => null),
      ]);
      setD({ today: tday, mtd, ytd, att }); setErr('');
    } catch (e) { setErr(errText(e, t)); }
  }, [t]);

  useFocusEffect(useCallback(() => { load(); const id = setInterval(load, 60000); return () => clearInterval(id); }, [load]));

  const cur = d?.ytd?.baseCurrency || '';
  const fin = (k) => ({ today: d?.today?.financial?.[k], mtd: d?.mtd?.financial?.[k], ytd: d?.ytd?.financial?.[k] });
  const op = d?.today?.operational || {};
  const bal = d?.ytd?.financial || {}; // AR/AP are as-of-now balances, range-independent

  const Line = ({ label, k }) => {
    const v = fin(k);
    return (
      <View style={st.tr}>
        <Text style={[st.cell, { flex: 1.4, color: C.text2, textAlign: 'left', fontWeight: '600' }]}>{label}</Text>
        <Text style={st.cell}>{money(v.today)}</Text>
        <Text style={st.cell}>{money(v.mtd)}</Text>
        <Text style={st.cell}>{money(v.ytd)}</Text>
      </View>
    );
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 14 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Text style={{ fontSize: 22, fontWeight: '800', color: C.text }}>{S.company?.name || 'SBG'}</Text>
      <Text style={{ color: C.muted, marginBottom: 12 }}>{t('Hello,')} {String(S.user?.name || '').split(' ')[0]} · {cur}</Text>
      {!d ? <Loading /> : (
        <>
          {!!err && <Text style={{ color: C.red, marginBottom: 8 }}>{err}</Text>}

          <Card style={{ marginBottom: 12 }}>
            <Text style={st.h}>{t('Business')}</Text>
            <View style={[st.tr, { borderBottomWidth: 1, borderBottomColor: C.border, paddingBottom: 6 }]}>
              <Text style={[st.cell, { flex: 1.4, textAlign: 'left', color: C.muted }]}>{' '}</Text>
              <Text style={[st.cell, st.th]}>{t('Today')}</Text>
              <Text style={[st.cell, st.th]}>{t('MTD')}</Text>
              <Text style={[st.cell, st.th]}>{t('YTD')}</Text>
            </View>
            <Line label={t('Sales')} k="sales" />
            <Line label={t('Received')} k="receipts" />
            <Line label={t('Expenses')} k="expenses" />
          </Card>

          <Text style={st.sec}>{t('Money (now)')}</Text>
          <Row style={{ marginBottom: 12 }}>
            <KPI label={t('Outstanding')} value={money(bal.owedByClients)} color={C.amber} />
            <KPI label={t('Payables')} value={money(bal.owedToSuppliers)} color={C.red} />
          </Row>
          <Row style={{ marginBottom: 12 }}>
            <KPI label={t('Overdue invoices')} value={bal.overdueInvoices ?? 0} color={C.red} />
            <KPI label={t('Net cash (YTD)')} value={money(fin('netCash').ytd)} color={C.green} />
          </Row>

          <Text style={st.sec}>{t('Team today')}</Text>
          {d.att?.totals && (
            <Row style={{ marginBottom: 12 }}>
              <KPI label={t('Present')} value={d.att.totals.present ?? 0} color={C.green} onPress={() => navigation.navigate('Team')} />
              <KPI label={t('Absent')} value={d.att.totals.notPunched ?? 0} color={C.red} onPress={() => navigation.navigate('Team')} />
              <KPI label={t('On leave')} value={d.att.totals.onLeave ?? 0} color={C.accent} onPress={() => navigation.navigate('Team')} />
            </Row>
          )}
          <Row style={{ marginBottom: 12 }}>
            <KPI label={t('Working now')} value={op.employeesWorkingNow ?? 0} color={C.green} onPress={() => navigation.navigate('Team')} />
            <KPI label={t('Visits today')} value={op.visitsToday ?? 0} color={C.primary} onPress={() => navigation.navigate('Clients')} />
            <KPI label={t('Active clients')} value={op.activeClients ?? 0} color={C.slate} onPress={() => navigation.navigate('Clients')} />
          </Row>
          {(op.openWorkOrders != null || op.visitsPendingReview != null) && (
            <Row style={{ marginBottom: 12 }}>
              <KPI label={t('Open work orders')} value={op.openWorkOrders ?? 0} color={C.accent} />
              <KPI label={t('Visits to review')} value={op.visitsPendingReview ?? 0} color={C.amber} />
            </Row>
          )}

          {(d.ytd?.financial?.topClients || []).length > 0 && (
            <Card>
              <Text style={st.h}>{t('Top clients (YTD)')}</Text>
              {d.ytd.financial.topClients.map((c, i) => (
                <View key={i} style={st.tr}>
                  <Text style={{ flex: 1, color: C.text }} numberOfLines={1}>{c.name}</Text>
                  <Text style={{ fontWeight: '700', color: C.text }}>{money(c.value, cur)}</Text>
                </View>
              ))}
            </Card>
          )}
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  h: { fontWeight: '800', color: C.text, marginBottom: 8, fontSize: 15 },
  sec: { fontWeight: '800', color: C.text2, marginBottom: 8, fontSize: 13, textTransform: 'uppercase' },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  cell: { flex: 1, textAlign: 'right', color: C.text, fontVariant: ['tabular-nums'], fontSize: 13 },
  th: { color: C.muted, fontWeight: '700', fontSize: 12 },
});
