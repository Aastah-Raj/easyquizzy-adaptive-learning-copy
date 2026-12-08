import { useRouter } from 'expo-router';
import { useEffect } from 'react';

// The onboarding step (choose exams, choose a look) does not exist any more.
// This file is only a safety net: if some screen still sends the student to /onboarding, he goes straight on to Home.
export default function Onboarding() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/(tabs)' as any);
  }, []);
  return null;
}