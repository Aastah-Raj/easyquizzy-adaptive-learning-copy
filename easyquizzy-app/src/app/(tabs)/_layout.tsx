import { Redirect, Tabs } from 'expo-router';
import { BookOpen, Home, Newspaper, Swords, User } from 'lucide-react-native';
import { ActivityIndicator, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../hooks/useAuth';

// Battle tab is greyed out and can not be opened (for now). Set to true to bring it back.
const BATTLE_ENABLED = false;
// Daily Test tab is greyed out and can not be opened (for now). Set to true to bring it back.
const DAILY_TEST_ENABLED = false;

export default function TabsLayout() {
  const { route } = useAuth();
  const insets = useSafeAreaInsets();

  // Still reading the phone / asking the server
  if (route === 'wait') {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#6366f1" />
      </View>
    );
  }

  // The tabs are only for a signed-in student WITH a school who finished onboarding. Where else to go is decided in ONE
  // place (nextRoute in hooks/useAuth.ts). "unreachable" (a login token but no answer from the server) goes to the
  // entry screen, which shows "Can't reach the server": the person is NOT sent to the login page.
  if (route !== '/(tabs)') {
    return <Redirect href={(route === 'unreachable' ? '/' : route) as any} />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#6366f1',
        tabBarInactiveTintColor: '#94a3b8',
        tabBarStyle: {
          backgroundColor: '#fff',
          borderTopWidth: 1,
          borderTopColor: '#e2e8f0',
          paddingBottom: insets.bottom > 0 ? insets.bottom : 8,
          paddingTop: 8,
          height: 60 + insets.bottom,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color }) => <Home size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="practice"
        options={{
          title: 'Practice',
          tabBarIcon: ({ color }) => <BookOpen size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="gk"
        options={{
          title: 'Daily Test', // was 'English' (and before that 'Daily GK'); the screen heading is "Daily Test" too
          tabBarIcon: ({ color }) => <Newspaper size={22} color={DAILY_TEST_ENABLED ? color : '#cbd5e1'} />,
          tabBarLabelStyle: DAILY_TEST_ENABLED ? undefined : { fontSize: 11, fontWeight: '600', color: '#cbd5e1' },
          tabBarItemStyle: DAILY_TEST_ENABLED ? undefined : { opacity: 0.5 },
          // Greyed out: tapping the tab does nothing
          tabBarButton: DAILY_TEST_ENABLED ? undefined : () => (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', opacity: 0.5 }} pointerEvents="none">
              <Newspaper size={22} color="#cbd5e1" />
              <Text style={{ fontSize: 11, fontWeight: '600', color: '#cbd5e1', marginTop: 3 }}>Daily Test</Text>
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="battle"
        options={{
          title: 'Battle',
          tabBarIcon: ({ color }) => <Swords size={22} color={BATTLE_ENABLED ? color : '#cbd5e1'} />,
          tabBarLabelStyle: BATTLE_ENABLED ? undefined : { fontSize: 11, fontWeight: '600', color: '#cbd5e1' },
          tabBarItemStyle: BATTLE_ENABLED ? undefined : { opacity: 0.5 },
          // Greyed out: tapping the tab does nothing
          tabBarButton: BATTLE_ENABLED ? undefined : () => (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', opacity: 0.5 }} pointerEvents="none">
              <Swords size={22} color="#cbd5e1" />
              <Text style={{ fontSize: 11, fontWeight: '600', color: '#cbd5e1', marginTop: 3 }}>Battle</Text>
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color }) => <User size={22} color={color} />,
        }}
      />
    </Tabs>
  );
}