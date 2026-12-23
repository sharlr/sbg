import React from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { C, avatarColor, initials } from './theme';
import { setLang } from './session';

export const Card = ({ children, style }) => <View style={[s.card, style]}>{children}</View>;

export const Row = ({ children, style }) => <View style={[s.row, style]}>{children}</View>;

export const Button = ({ title, onPress, disabled, busy, kind = 'primary', style }) => (
  <TouchableOpacity activeOpacity={0.85} disabled={disabled || busy} onPress={onPress}
    style={[s.btn, kind === 'ghost' ? s.btnGhost : kind === 'danger' ? s.btnDanger : s.btnPrimary, (disabled || busy) && { opacity: 0.5 }, style]}>
    {busy ? <ActivityIndicator color={kind === 'ghost' ? C.primary : '#fff'} />
      : <Text style={[s.btnText, kind === 'ghost' && { color: C.primary }]}>{title}</Text>}
  </TouchableOpacity>
);

export const Field = ({ label, ...props }) => (
  <View style={{ marginBottom: 12 }}>
    {!!label && <Text style={s.label}>{label}</Text>}
    <TextInput placeholderTextColor={C.muted} style={s.input} {...props} />
  </View>
);

export const Avatar = ({ name, size = 40, dot }) => (
  <View style={{ width: size, height: size }}>
    <View style={[s.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColor(name) }]}>
      <Text style={{ color: '#fff', fontWeight: '700', fontSize: size * 0.38 }}>{initials(name)}</Text>
    </View>
    {!!dot && <View style={[s.dot, { backgroundColor: dot }]} />}
  </View>
);

export const Badge = ({ text, color = C.slate }) => (
  <View style={[s.badge, { backgroundColor: color + '22', borderColor: color + '55' }]}>
    <Text style={{ color, fontSize: 11, fontWeight: '700' }}>{text}</Text>
  </View>
);

export const Stars = ({ value = 0 }) => (
  <Text style={{ color: C.amber, fontSize: 12 }}>{'★'.repeat(Math.round(value))}{'☆'.repeat(Math.max(0, 5 - Math.round(value)))}</Text>
);

export const KPI = ({ label, value, onPress, color = C.primary }) => {
  const Wrap = onPress ? TouchableOpacity : View;
  return (
    <Wrap activeOpacity={0.85} onPress={onPress} style={[s.card, s.kpi]}>
      <Text style={{ color, fontSize: 26, fontWeight: '800' }}>{value}</Text>
      <Text style={{ color: C.muted, fontSize: 12, marginTop: 2, textAlign: 'center' }}>{label}</Text>
    </Wrap>
  );
};

export const Empty = ({ children }) => (
  <View style={{ padding: 28, alignItems: 'center' }}><Text style={{ color: C.muted }}>{children}</Text></View>
);

export const Loading = () => <View style={{ padding: 40, alignItems: 'center' }}><ActivityIndicator color={C.primary} /></View>;

export function LangSwitch() {
  const { i18n } = useTranslation();
  const set = (l) => { i18n.changeLanguage(l); setLang(l); };
  return (
    <Row>
      {['en', 'fr'].map((l) => (
        <TouchableOpacity key={l} onPress={() => set(l)} style={[s.lang, i18n.language === l && s.langOn]}>
          <Text style={{ color: i18n.language === l ? '#fff' : C.text2, fontWeight: '700', fontSize: 12 }}>{l.toUpperCase()}</Text>
        </TouchableOpacity>
      ))}
    </Row>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  btn: { borderRadius: 12, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: C.primary }, btnDanger: { backgroundColor: C.red },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.border },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  label: { color: C.text2, fontSize: 12, fontWeight: '700', marginBottom: 5 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: C.text },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', right: 0, bottom: 0, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: '#fff' },
  badge: { borderRadius: 7, borderWidth: 1, paddingHorizontal: 7, paddingVertical: 2 },
  kpi: { flex: 1, alignItems: 'center', paddingVertical: 16 },
  lang: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border },
  langOn: { backgroundColor: C.primary, borderColor: C.primary },
});
