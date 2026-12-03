import React, { useState } from 'react';
import { View, Text, ScrollView, KeyboardAvoidingView, Platform, Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card, Field, Button, LangSwitch, Row, Avatar } from '../core/ui';
import { C } from '../core/theme';
import { login, forgetCompany, S } from '../core/session';
import { errText } from '../core/format';

export default function LoginScreen({ navigation }) {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function go() {
    setBusy(true); setErr('');
    try {
      const user = await login(email, password);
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
              <Text style={{ color: C.muted, fontSize: 12 }}>{t('HR app')}</Text>
            </View>
          </Row>
          <LangSwitch />
        </Row>
        <Card>
          <Field label={t('Email')} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" />
          <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry />
          {!!err && <Text style={{ color: C.red, marginBottom: 10 }}>{err}</Text>}
          <Button title={t('Sign in')} onPress={go} busy={busy} disabled={!email || !password} />
          <Button title={t('Change company')} kind="ghost" onPress={changeCompany} style={{ marginTop: 10 }} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
