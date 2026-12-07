import AsyncStorage from '@react-native-async-storage/async-storage';

// Saves the result of every finished practice on the phone (nothing is sent to the server).
// One list per student (the key has the user id), so two children on one phone do not see each other's scores.
// The Profile screen reads this list to show past scores and trends.

export type Tally = { right: number; shown: number };

export type PracticeRecord = {
  id: string;
  at: number;                          // when it was finished (ms since 1970)
  mode: string;                        // quick / adaptive / exam
  level: string | null;                // level picked on the Practice screen (null = all levels)
  levelLabel: string;
  score: number;
  total: number;
  path?: number[];                     // adaptive only: the difficulty level (1-5) of every question, in order
  byLevel: Record<string, Tally>;      // language level of the questions (PRE_A1, A1 ...)
  bySubject: Record<string, Tally>;    // subject code of the questions
  byTopic?: Record<string, Tally>;     // topic of the questions (Grammar, Spelling ...): only practices made after the topics were added have it
};

const KEY_PREFIX = 'eq_practice_history_v1:';
const MAX_RECORDS = 200;               // the oldest ones are dropped after this, so the storage never grows without end

function keyFor(userId: string): string {
  return KEY_PREFIX + userId;
}

// newest first. Never throws: if something is wrong the list is simply empty.
export async function loadPractice(userId: string): Promise<PracticeRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(userId));
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? (list as PracticeRecord[]) : [];
  } catch {
    return [];
  }
}

export async function savePractice(userId: string, rec: PracticeRecord): Promise<void> {
  try {
    const list = await loadPractice(userId);
    list.unshift(rec);
    await AsyncStorage.setItem(keyFor(userId), JSON.stringify(list.slice(0, MAX_RECORDS)));
  } catch {
    // saving the history must never break the practice screen
  }
}

export async function clearPractice(userId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(keyFor(userId));
  } catch {}
}