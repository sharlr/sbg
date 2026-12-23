import React, { useState, useEffect } from 'react';
import { View, Text, ScrollView, KeyboardAvoidingView, Platform, Alert, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card, Field, Button, LangSwitch, Row, Avatar } from '../core/ui';
import { C } from '../core/theme';
import { login, forgetCompany, getSavedLogin, saveLogin, clearSavedLogin, S } from '../core/session';
import { errText } from '../core/format';

export default function LoginScreen({ navigation }) {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { getSavedLogin().then((c) => { if (c) { setEmail(c.email || ''); setPassword(c.password || ''); setRemember(true); } }); }, []);

  async function go() {
    setBusy(true); setErr('');
    try {
      const user = await login(email, password);
      if (remember) await saveLogin(email.trim(), password); else await clearSavedLogin();
      if (user.locale && !['en', 'fr'].includes(i18n.language)) i18n.changeLanguage(user.locale);
      navigation.replace('Main');
    } catch (e) { setErr(e.wrongApp ? e.message : errText(e, t)); }
    setBusy(false);
  }
  function changeCompany() {
    Alert.alert(t('Change company'), t('Disconnect this phone from the company?'), [
      { text: t('Cancel') || 'Cancel', style: 'cancel' },
      { text: t('Change company'), style: 'destructive', onPress: async () => { await forgetCompany(); navigation.replace('Setup'); } },
    ]);
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 70 }}>
        <Row style={{ justifyContent: 'space-between', marginBottom: 20 }}>
          <Row>
            <Avatar name={S.company?.name || 'SBG'} size={44} />
            <View style={{ marginLeft: 10 }}>
              <Text style={{ fontSize: 18, fontWeight: '800', color: C.text }}>{S.company?.name || 'SBG'}</Text>
              <Text style={{ color: C.muted, fontSize: 12 }}>{t('CEO app')}</Text>
            </View>
          </Row>
          <LangSwitch />
        </Row>
        <Card>
          <Field label={t('Email')} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" />
          <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry />
          <TouchableOpacity activeOpacity={0.7} onPress={() => setRemember((v) => !v)} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
            <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: remember ? C.primary : C.border, backgroundColor: remember ? C.primary : '#fff', alignItems: 'center', justifyContent: 'center' }}>
              {remember && <Text style={{ color: '#fff', fontWeight: '800', fontSize: 14 }}>✓</Text>}
            </View>
            <Text style={{ color: C.text2, marginLeft: 10, fontWeight: '600' }}>{t('Remember me')}</Text>
          </TouchableOpacity>
          {!!err && <Text style={{ color: C.red, marginBottom: 10 }}>{err}</Text>}
          <Button title={t('Sign in')} onPress={go} busy={busy} disabled={!email || !password} />
          <Button title={t('Change company')} kind="ghost" onPress={changeCompany} style={{ marginTop: 10 }} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
