import React from 'react';
import { View, Text, ScrollView, Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card, Row, Button, Avatar, LangSwitch } from '../core/ui';
import { C } from '../core/theme';
import { S, logout, forgetCompany } from '../core/session';

export default function ProfileScreen({ navigation }) {
  const { t } = useTranslation();

  function signOut() {
    Alert.alert(t('Sign out'), t('Sign out of the app?'), [
      { text: 'Cancel', style: 'cancel' },
      { text: t('Sign out'), style: 'destructive', onPress: async () => { await logout(); navigation.getParent()?.replace?.('Login') ?? navigation.replace('Login'); } },
    ]);
  }
  function changeCompany() {
    Alert.alert(t('Change company'), t('Disconnect this phone from the company?'), [
      { text: 'Cancel', style: 'cancel' },
      { text: t('Change company'), style: 'destructive', onPress: async () => { await forgetCompany(); navigation.replace('Setup'); } },
    ]);
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 14 }}>
      <Card>
        <Row>
          <Avatar name={S.user?.name || 'U'} size={48} />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.text }}>{S.user?.name}</Text>
            <Text style={{ color: C.muted, fontSize: 12 }}>{(S.user?.roles || []).join(', ') || '—'} · {S.company?.name}</Text>
          </View>
        </Row>
      </Card>

      <Card style={{ marginTop: 12 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={{ color: C.text2, fontWeight: '700' }}>{t('Language')}</Text>
          <LangSwitch />
        </Row>
        <View style={{ height: 10 }} />
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={{ color: C.text2, fontWeight: '700' }}>{t('Server address')}</Text>
          <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>{S.site}</Text>
        </Row>
      </Card>

      <View style={{ marginTop: 16, gap: 10 }}>
        <Button title={t('Change company')} kind="ghost" onPress={changeCompany} />
        <Button title={t('Sign out')} kind="danger" onPress={signOut} />
      </View>
    </ScrollView>
  );
}
