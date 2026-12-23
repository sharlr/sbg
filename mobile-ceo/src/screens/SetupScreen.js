import React, { useState } from 'react';
import { View, Text, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card, Field, Button, LangSwitch, Row } from '../core/ui';
import { C } from '../core/theme';
import { connect } from '../core/session';
import { errText } from '../core/format';

export default function SetupScreen({ navigation }) {
  const { t } = useTranslation();
  const [server, setServer] = useState('https://sbg.nexusrajan.com');
  const [slug, setSlug] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [found, setFound] = useState(null);

  async function go() {
    setBusy(true); setErr(''); setFound(null);
    try {
      const data = await connect(server, slug);
      setFound(data);
      setTimeout(() => navigation.replace('Login'), 500);
    } catch (e) { setErr(e.notFound ? t('Company not found') : errText(e, t)); }
    setBusy(false);
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 70 }}>
        <Row style={{ justifyContent: 'space-between', marginBottom: 20 }}>
          <Text style={{ fontSize: 24, fontWeight: '800', color: C.primary }}>SBG · {t('CEO app')}</Text>
          <LangSwitch />
        </Row>
        <Card>
          <Field label={t('Server address')} value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://sbg.nexusrajan.com" />
          <Field label={t('Company code')} value={slug} onChangeText={setSlug} autoCapitalize="none" autoCorrect={false} placeholder="nexusrajan" />
          {!!err && <Text style={{ color: C.red, marginBottom: 10 }}>{err}</Text>}
          {!!found && <Text style={{ color: C.green, marginBottom: 10, fontWeight: '700' }}>✓ {found.name}</Text>}
          <Button title={t('Connect')} onPress={go} busy={busy} disabled={!server || !slug} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
