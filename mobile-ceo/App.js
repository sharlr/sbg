import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator, Text } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { StatusBar } from 'expo-status-bar';
import { I18nextProvider, useTranslation } from 'react-i18next';
import i18n from './src/core/i18n';
import { C } from './src/core/theme';
import { boot, hasSetup, isLoggedIn, getLang, setOnExpire } from './src/core/session';

import SetupScreen from './src/screens/SetupScreen';
import LoginScreen from './src/screens/LoginScreen';
import OverviewScreen from './src/screens/OverviewScreen';
import FinanceScreen from './src/screens/FinanceScreen';
import ClientsScreen from './src/screens/ClientsScreen';
import TeamScreen from './src/screens/TeamScreen';
import ChatScreen from './src/screens/ChatScreen';
import ChatThreadScreen from './src/screens/ChatThreadScreen';
import EmployeeScreen from './src/screens/EmployeeScreen';
import JourneyScreen from './src/screens/JourneyScreen';
import ProfileScreen from './src/screens/ProfileScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const ICONS = { Overview: '📊', Finance: '💰', Clients: '🏢', Team: '👥', Chat: '💬', Profile: '👤' };

function Main() {
  const { t } = useTranslation();
  const tab = (name) => ({ tabBarLabel: t(name), tabBarIcon: ({ focused }) => <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.5 }}>{ICONS[name]}</Text> });
  return (
    <Tab.Navigator screenOptions={{ tabBarActiveTintColor: C.primary, headerStyle: { backgroundColor: '#fff' }, headerTitleStyle: { color: C.text } }}>
      <Tab.Screen name="Overview" component={OverviewScreen} options={{ ...tab('Overview'), title: t('Overview') }} />
      <Tab.Screen name="Finance" component={FinanceScreen} options={{ ...tab('Finance'), title: t('Finance') }} />
      <Tab.Screen name="Clients" component={ClientsScreen} options={{ ...tab('Clients'), title: t('Clients') }} />
      <Tab.Screen name="Team" component={TeamScreen} options={{ ...tab('Team'), title: t('Team') }} />
      <Tab.Screen name="Chat" component={ChatScreen} options={{ ...tab('Chat'), title: t('Messages') }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ ...tab('Profile'), title: t('Profile') }} />
    </Tab.Navigator>
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [initial, setInitial] = useState('Setup');
  const navRef = React.useRef(null);

  useEffect(() => {
    (async () => {
      await boot();
      const lang = await getLang();
      if (lang) i18n.changeLanguage(lang);
      setInitial(!hasSetup() ? 'Setup' : !isLoggedIn() ? 'Login' : 'Main');
      setReady(true);
    })();
    setOnExpire(() => navRef.current?.reset({ index: 0, routes: [{ name: 'Login' }] }));
  }, []);

  if (!ready) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg }}><ActivityIndicator color={C.primary} /></View>;

  return (
    <I18nextProvider i18n={i18n}>
      <StatusBar style="dark" />
      <NavigationContainer ref={navRef}>
        <Stack.Navigator initialRouteName={initial} screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Setup" component={SetupScreen} />
          <Stack.Screen name="Login" component={LoginScreen} />
          <Stack.Screen name="Main" component={Main} />
          <Stack.Screen name="Employee" component={EmployeeScreen} options={{ headerShown: true, title: '', headerBackTitle: ' ' }} />
          <Stack.Screen name="Journey" component={JourneyScreen} options={{ headerShown: true, title: '', headerBackTitle: ' ' }} />
          <Stack.Screen name="ChatThread" component={ChatThreadScreen} options={{ headerShown: true, title: '', headerBackTitle: ' ' }} />
        </Stack.Navigator>
      </NavigationContainer>
    </I18nextProvider>
  );
}
