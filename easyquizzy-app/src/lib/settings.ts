// App settings kept on this phone (not on the server). Changed in the Settings screen, read by any screen with useSettings().
//   showQuestionCounts  false = no "10 questions", "(123)" and "Only N questions" texts (Practice, Home)
//   showHelpText        false = the long explaining sentences are short
// Everything is off by default: the screens are clean, a student who wants the numbers switches them on.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export type AppSettings = {
  showQuestionCounts: boolean;
  showHelpText: boolean;
};

const DEFAULTS: AppSettings = { showQuestionCounts: false, showHelpText: false };
const KEY = 'app_settings';

let current: AppSettings = { ...DEFAULTS };
let loaded = false;
const listeners = new Set<(s: AppSettings) => void>();

function publish(next: AppSettings) {
  current = next;
  listeners.forEach((l) => l(next));
}

async function loadSettings() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        publish({
          showQuestionCounts: parsed.showQuestionCounts === true,
          showHelpText: parsed.showHelpText === true,
        });
      }
    }
  } catch {
    /* unreadable settings: the defaults stay */
  }
  loaded = true;
}

export async function setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
  const next = { ...current, [key]: value };
  publish(next);
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* the screen already shows the new value; it just will not be remembered */
  }
}

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings>(current);
  useEffect(() => {
    listeners.add(setSettings);
    if (!loaded) void loadSettings();
    else setSettings(current);
    return () => {
      listeners.delete(setSettings);
    };
  }, []);
  return { settings, setSetting };
}