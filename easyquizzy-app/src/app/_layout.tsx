import { Stack, useRootNavigationState, useRouter, useSegments } from 'expo-router';
import { useEffect, useRef } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { patchUser, useAuth } from '../hooks/useAuth';
import { onSchoolRequired } from '../lib/api';

// Screens a signed-in student WITHOUT a school may stay on: the school code screen itself, and the sign-in pages.
const OPEN_WITHOUT_SCHOOL = ['school', 'auth', 'forgot-password'];
// Screens a SIGNED-OUT person may stay on.
const OPEN_WHEN_SIGNED_OUT = ['auth', 'forgot-password'];

// The gate. Where a person must be is decided in ONE place (nextRoute in hooks/useAuth.ts, read as `route`):
//  * a signed-in student who has no school yet is sent to /school before anything else (Home, onboarding, ...)
//  * a person who WAS signed in and is signed out now (the server answered 401 to any call, or he signed out) is sent
//    to /auth, also from screens outside the tabs (exam, battle room, ...)
// It also reacts when ANY api call answers "Please choose your school first." (see onSchoolRequired).
function SchoolGate() {
  const router = useRouter();
  const segments = useSegments();
  const navigation = useRootNavigationState();
  const { route } = useAuth();
  const hadUser = useRef(false);

  // any screen's api call gets "Please choose your school first." -> the user has no school: needsSchool becomes true
  useEffect(
    () => onSchoolRequired(() => { void patchUser({ school_id: null, school_name: null }); }),
    []
  );

  const first = (segments as string[])[0];
  useEffect(() => {
    if (!navigation?.key) return; // the navigator is not ready yet

    if (route === '/school') {
      hadUser.current = true;
      if (first && OPEN_WITHOUT_SCHOOL.includes(first)) return;
      router.replace('/school' as any);
      return;
    }

    if (route === '/onboarding' || route === '/(tabs)') {
      hadUser.current = true;
      return;
    }

    if (route === '/auth' && hadUser.current) {
      hadUser.current = false;
      if (first && OPEN_WHEN_SIGNED_OUT.includes(first)) return;
      router.replace('/auth' as any);
    }
  }, [navigation?.key, route, first]);

  return null;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <Stack screenOptions={{ headerShown: false }} />
      <SchoolGate />
    </SafeAreaProvider>
  );
}