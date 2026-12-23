import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, ScrollView, TouchableOpacity, FlatList, StyleSheet } from 'react-native';
import Slider from '../core/Slider';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { Card, Row, KPI, Loading, Avatar } from '../core/ui';
import { C, initials } from '../core/theme';
import LeafletMap from '../core/LeafletMap';
import { api } from '../core/api';
import { hhmm, km, isoDay, errText } from '../core/format';

const SPEEDS = [0.5, 1, 2, 4, 8];

export default function JourneyScreen({ route }) {
  const { t } = useTranslation();
  const [people, setPeople] = useState([]);
  const [emp, setEmp] = useState(route?.params ? { id: route.params.id, name: route.params.name } : null);
  const [day, setDay] = useState(isoDay());
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  // playback
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [tms, setTms] = useState(0); // virtual ms into the shift
  const timer = useRef(null);

  useFocusEffect(useCallback(() => {
    api.teamStatus().then((d) => { setPeople(d.employees); if (!emp && d.employees[0]) setEmp({ id: d.employees[0].id, name: d.employees[0].name }); }).catch(() => {});
  }, []));

  useEffect(() => {
    if (!emp) return;
    setData(null); setErr(''); setPlaying(false); setTms(0);
    api.route(emp.id, day).then(setData).catch((e) => setErr(errText(e, t)));
  }, [emp?.id, day]);

  const pings = data?.pings || [];
  const times = pings.map((p) => new Date(p.recordedAt).getTime());
  const start = times[0] || 0;
  const duration = times.length ? times[times.length - 1] - start : 0;
  const routePts = pings.map((p) => [Number(p.latitude), Number(p.longitude)]);
  const visitMarkers = (data?.visits || []).filter((v) => v.latitude != null).map((v, i) => ({ lat: Number(v.latitude), lng: Number(v.longitude), color: C.blue, text: String(i + 1), label: v.client }));

  // play loop: whole shift in ~40s at 1×
  useEffect(() => {
    clearInterval(timer.current);
    if (playing && duration) {
      timer.current = setInterval(() => setTms((p) => {
        const n = p + (duration / 400) * speed; // 100ms tick, 400 ticks ≈ 40s
        if (n >= duration) { setPlaying(false); return duration; }
        return n;
      }), 100);
    }
    return () => clearInterval(timer.current);
  }, [playing, duration, speed]);

  // move the walker as the virtual clock advances
  useEffect(() => {
    if (!times.length) return;
    const now = start + tms;
    let i = times.findIndex((x) => x >= now);
    if (i <= 0) i = times.length === 1 ? 0 : 1;
    const a = routePts[i - 1] || routePts[0], b = routePts[i] || routePts[0];
    const span = (times[i] ?? times[i - 1]) - (times[i - 1] ?? times[0]) || 1;
    const f = Math.min(1, Math.max(0, (now - (times[i - 1] ?? times[0])) / span));
    LeafletMap._move?.({ lat: a[0] + (b[0] - a[0]) * f, lng: a[1] + (b[1] - a[1]) * f, label: initials(emp?.name), color: '#db2777' }, playing, i);
  }, [tms, pings.length]);

  const clock = duration ? hhmm(new Date(start + tms)) : '--:--';

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 12 }}>
      <FlatList horizontal showsHorizontalScrollIndicator={false} data={people} keyExtractor={(e) => e.id} style={{ marginBottom: 10 }}
        renderItem={({ item }) => (
          <TouchableOpacity onPress={() => setEmp({ id: item.id, name: item.name })} style={[st.chip, emp?.id === item.id && st.chipOn]}>
            <Text style={{ color: emp?.id === item.id ? '#fff' : C.text2, fontWeight: '700', fontSize: 12 }}>{item.name.split(' ')[0]}</Text>
          </TouchableOpacity>
        )} />

      <Row style={{ justifyContent: 'space-between', marginBottom: 10 }}>
        <TouchableOpacity onPress={() => setDay(isoDay(new Date(new Date(day).getTime() - 86400000)))} style={st.day}><Text style={st.dayTxt}>‹</Text></TouchableOpacity>
        <Text style={{ fontWeight: '700', color: C.text }}>{day === isoDay() ? (t('Now') ? 'Today' : 'Today') : day}</Text>
        <TouchableOpacity disabled={day >= isoDay()} onPress={() => setDay(isoDay(new Date(new Date(day).getTime() + 86400000)))} style={[st.day, day >= isoDay() && { opacity: 0.3 }]}><Text style={st.dayTxt}>›</Text></TouchableOpacity>
      </Row>

      {!data ? <Loading /> : !pings.length ? <Card><Text style={{ color: C.muted, textAlign: 'center' }}>{err || 'No route for this day.'}</Text></Card> : (
        <>
          <Row style={{ marginBottom: 10 }}>
            <KPI label={t('Shift start')} value={hhmm(data.shift.start)} color={C.green} />
            <KPI label={t('Shift end')} value={data.shift.end ? hhmm(data.shift.end) : t('Active')} color={C.slate} />
            <KPI label={t('Distance')} value={km(data.km)} color={C.primary} />
          </Row>

          <Card style={{ padding: 0, overflow: 'hidden', height: 340 }}>
            <LeafletMap route={routePts} markers={visitMarkers} fit playback style={{ flex: 1 }} />
          </Card>

          <Card style={{ marginTop: 10 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <TouchableOpacity onPress={() => { if (tms >= duration) setTms(0); setPlaying(!playing); }} style={st.play}>
                <Text style={{ color: '#fff', fontWeight: '800' }}>{playing ? `⏸ ${t('Pause')}` : `▶ ${t('Play')}`}</Text>
              </TouchableOpacity>
              <Row>
                {SPEEDS.map((sp) => (
                  <TouchableOpacity key={sp} onPress={() => setSpeed(sp)} style={[st.sp, speed === sp && st.spOn]}>
                    <Text style={{ color: speed === sp ? '#fff' : C.text2, fontSize: 11, fontWeight: '700' }}>{sp}×</Text>
                  </TouchableOpacity>
                ))}
              </Row>
              <Text style={{ fontWeight: '800', color: C.text }}>{clock}</Text>
            </Row>
            <Slider minimumValue={0} maximumValue={duration || 1} value={tms} onValueChange={(v) => { setPlaying(false); setTms(v); }}
              minimumTrackTintColor={C.primary} maximumTrackTintColor={C.border} thumbTintColor={C.primary} style={{ marginTop: 6 }} />
          </Card>

          <Text style={{ fontWeight: '800', color: C.text, marginTop: 14, marginBottom: 6 }}>{t('Stops')}</Text>
          {data.visits.map((v, i) => (
            <Card key={v.id} style={{ marginBottom: 8 }}>
              <Text style={{ fontWeight: '700', color: C.text }}>{i + 1}. {v.client}</Text>
              <Text style={{ color: C.muted, fontSize: 12 }}>{hhmm(v.checkInAt)}{v.checkOutAt ? `–${hhmm(v.checkOutAt)}` : ''}</Text>
            </Card>
          ))}
          <View style={{ height: 24 }} />
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, marginRight: 8 },
  chipOn: { backgroundColor: C.primary, borderColor: C.primary },
  day: { width: 40, height: 36, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  dayTxt: { fontSize: 20, color: C.text },
  play: { backgroundColor: C.primary, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 8 },
  sp: { paddingHorizontal: 7, paddingVertical: 6, borderRadius: 7, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, marginHorizontal: 2 },
  spOn: { backgroundColor: C.accent, borderColor: C.accent },
});
