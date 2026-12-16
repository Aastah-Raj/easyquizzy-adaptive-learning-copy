// The student's Coins / streak / level, loaded ONCE and shared by every screen (Home, Profile ...).
// Why: each screen used to ask the server on its own and showed 0 until the answer came (a sleeping server takes long).
// Now the last known numbers are shown at once (kept in memory and on the phone), and a fresh answer replaces them.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';
import { statsApi } from '../lib/api';
import { useAuth } from './useAuth';

type Stats = any;

let cache: Stats | null = null;
let cacheUser: string | null = null;
let inflight: Promise<void> | null = null;
let inflightUser: string | null = null;
const listeners = new Set<(s: Stats | null) => void>();
const keyFor = (id: string) => `stats_cache:${id}`;

function publish(s: Stats | null) {
  cache = s;
  listeners.forEach((l) => l(s));
}

function fetchStats(userId: string): Promise<void> {
  if (inflight && inflightUser === userId) return inflight;
  inflightUser = userId;
  inflight = (async () => {
    try {
      const data = await statsApi.get();
      if (cacheUser !== userId) return; // somebody else signed in meanwhile
      publish(data);
      try {
        await AsyncStorage.setItem(keyFor(userId), JSON.stringify(data));
      } catch {
        /* not remembered, no problem */
      }
    } catch {
      /* the old numbers stay on the screen */
    } finally {
      inflight = null;
      inflightUser = null;
    }
  })();
  return inflight;
}

export function useStats() {
  const { user } = useAuth();
  const userId = user?.id ? String(user.id) : null;
  const [stats, setStats] = useState<Stats | null>(cacheUser === userId ? cache : null);

  useEffect(() => {
    listeners.add(setStats);
    return () => {
      listeners.delete(setStats);
    };
  }, []);

  useEffect(() => {
    if (!userId || cacheUser === userId) return;
    cacheUser = userId;
    publish(null);
    AsyncStorage.getItem(keyFor(userId))
      .then((raw) => {
        if (raw && cacheUser === userId && cache === null) {
          try {
            publish(JSON.parse(raw));
          } catch {
            /* broken copy: ignored */
          }
        }
      })
      .catch(() => {});
  }, [userId]);

  const refresh = useCallback(async () => {
    if (userId) await fetchStats(userId);
  }, [userId]);

  return { stats, refresh };
}