import { Redirect, Tabs } from 'expo-router';
import { BookOpen, Home, Newspaper, Swords, User } from 'lucide-react-native';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../hooks/useAuth';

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
          title: 'Daily GK',
          tabBarIcon: ({ color }) => <Newspaper size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="battle"
        options={{
          title: 'Battle',
          tabBarIcon: ({ color }) => <Swords size={22} color={color} />,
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