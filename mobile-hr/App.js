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
import HomeScreen from './src/screens/HomeScreen';
import TeamScreen from './src/screens/TeamScreen';
import LiveMapScreen from './src/screens/LiveMapScreen';
import EmployeeScreen from './src/screens/EmployeeScreen';
import JourneyScreen from './src/screens/JourneyScreen';
import AlertsScreen from './src/screens/AlertsScreen';
import ChatScreen from './src/screens/ChatScreen';
import ChatThreadScreen from './src/screens/ChatThreadScreen';
import ProfileScreen from './src/screens/ProfileScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const ICONS = { Home: '🏠', Team: '👥', Live: '📡', Journey: '🧭', Alerts: '🔔', Chat: '💬', Profile: '👤' };

function Main() {
  const { t } = useTranslation();
  const tab = (name) => ({ tabBarLabel: t(name), tabBarIcon: ({ focused }) => <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.5 }}>{ICONS[name]}</Text> });
  return (
    <Tab.Navigator screenOptions={{ tabBarActiveTintColor: C.primary, headerStyle: { backgroundColor: '#fff' }, headerTitleStyle: { color: C.text } }}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ ...tab('Home'), title: t('Home') }} />
      <Tab.Screen name="Team" component={TeamScreen} options={{ ...tab('Team'), title: t('Team') }} />
      <Tab.Screen name="Live" component={LiveMapScreen} options={{ ...tab('Live'), title: t('Live map') }} />
      <Tab.Screen name="Journey" component={JourneyScreen} options={{ ...tab('Journey'), title: t('Journey') }} />
      <Tab.Screen name="Alerts" component={AlertsScreen} options={{ ...tab('Alerts'), title: t('Alerts') }} />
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
          <Stack.Screen name="ChatThread" component={ChatThreadScreen} options={{ headerShown: true, title: '', headerBackTitle: ' ' }} />
        </Stack.Navigator>
      </NavigationContainer>
    </I18nextProvider>
  );
}
