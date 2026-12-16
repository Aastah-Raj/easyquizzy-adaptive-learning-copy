import { useRouter } from 'expo-router';
import { BookOpen, Sparkles, Zap } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ApiError, getToken, isSchoolRequiredError, quizApi } from '../../lib/api';
import { countByLevel, loadPack } from '../../lib/question-bank';
import { useSettings } from '../../lib/settings';

type CatalogItem = { code: string; name: string; count: number };
type CatalogChapter = CatalogItem & { subject_code: string | null; grades: string[] };
type Catalog = { subjects: CatalogItem[]; grades: CatalogItem[]; chapters: CatalogChapter[] };

// true  = Practice uses the questions that are built into the app (encrypted, works without the server)
// false = the old way: the questions come from the server (all the old code below still works)
const USE_LOCAL_BANK = true;

// A subject chip is shown if it has at least this many questions in the bank.
// 1 = show every subject that has any question (small subjects like English get a chip too;
// the session cards then warn "Only N questions available here").
const MIN_QUESTIONS_FOR_SUBJECT = 1;

// A chapter chip is shown only if it has at least this many questions
// (a chapter with 1-4 questions is not worth a chip; those questions still
// come up when "All chapters" is selected).
const MIN_QUESTIONS_FOR_CHAPTER = 5;

const PRESETS = [
  { key: 'quick', title: 'Quick 10', desc: '10 questions · 5 min', n: 10, secs: 300 },
  { key: 'adaptive', title: 'Adaptive 20', desc: '20 questions · 12 min', n: 20, secs: 720 },
  { key: 'exam', title: 'Mock exam 30', desc: '30 questions · 25 min', n: 30, secs: 1500 },
];

// What the session cards say when the numbers are switched off (Settings > Number of questions)
const SHORT_DESC: Record<string, string> = {
  quick: 'A short practice',
  adaptive: 'Gets easier or harder with your answers',
  exam: 'A longer mock test',
};
// "Quick 10" -> "Quick", "Mock exam 30" -> "Mock exam"
const withoutNumber = (t: string) => t.replace(/\s+\d+$/, '');

// A "Try again" button makes sense when the server was asleep / not reachable (503, 504, no network, timeout).
// NOT for 502 ("questions are not set up for your school"), 403 (school not active) or 429 (too many attempts):
// those texts are shown as the server wrote them.
function isRetryable(e: unknown): boolean {
  return e instanceof ApiError && (e.kind === 'network' || e.kind === 'timeout' || e.status === 503 || e.status === 504);
}

export default function Practice() {
  const router = useRouter();
  const { settings } = useSettings();
  const showCounts = settings.showQuestionCounts;   // Settings: show how many questions
  const showHelp = settings.showHelpText;           // Settings: the longer explaining sentences
  const [subject, setSubject] = useState<string | null>(null);   // subject code, e.g. HISTORY
  const [grade, setGrade] = useState<string | null>(null);       // class code, e.g. G7
  const [chapter, setChapter] = useState<string | null>(null);   // chapter code, e.g. RIVERS
  const [level, setLevel] = useState<string | null>(null);       // built-in questions: PRE_A1, A1 ... (null = all levels)
  const [busy, setBusy] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [catalogError, setCatalogError] = useState('');  // the server's own text (403, 502, 503, 429), '' = use the default

  // The levels and how many questions each has (from the built-in pack)
  const localLevels = useMemo(() => {
    if (!USE_LOCAL_BANK) return [] as { code: string; label: string; count: number }[];
    const counts = countByLevel();
    return loadPack().levels
      .map((l) => ({ code: l.code, label: l.label, count: counts[l.code] ?? 0 }))
      .filter((l) => l.count > 0);
  }, []);
  const localTotal = localLevels.reduce((s, l) => s + l.count, 0);

  function loadCatalog() {
    setCatalogState('loading');
    setCatalogError('');
    quizApi
      .catalog()
      .then((c: Catalog) => { setCatalog(c); setCatalogState('ready'); })
      .catch((err: unknown) => {
        // "Please choose your school first." is handled once for the whole app (the school screen opens): no error text here
        if (err instanceof ApiError && err.kind === 'http' && !isSchoolRequiredError(err)) setCatalogError(err.message);
        setCatalogState('error');
      });
  }
  useEffect(() => { if (!USE_LOCAL_BANK) loadCatalog(); }, []);

  // Chips come from what REALLY has questions (Admin Console), not from a fixed list.
  const subjects = (catalog?.subjects ?? [])
    .filter(s => s.count >= MIN_QUESTIONS_FOR_SUBJECT)
    .sort((a, b) => b.count - a.count);
  const subjectChapters = subject ? (catalog?.chapters ?? []).filter(c => c.subject_code === subject) : [];
  const gradesOfSubject = new Set(subjectChapters.flatMap(c => c.grades));
  const grades = (catalog?.grades ?? []).filter(g => !subject || gradesOfSubject.has(g.code));
  const chapters = subjectChapters
    .filter(c => c.count >= MIN_QUESTIONS_FOR_CHAPTER)
    .filter(c => !grade || c.grades.includes(grade))
    .sort((a, b) => b.count - a.count);

  const subjectInfo = subjects.find(s => s.code === subject);
  const chapterInfo = chapters.find(c => c.code === chapter);
  // How many questions exist for the current pick (unknown when a class is also picked).
  const available: number | null = USE_LOCAL_BANK
    ? (level ? (localLevels.find(l => l.code === level)?.count ?? 0) : localTotal)
    : (grade ? null : (chapterInfo?.count ?? subjectInfo?.count ?? null));

  function pickSubject(code: string | null) { setSubject(code); setGrade(null); setChapter(null); }
  function pickGrade(code: string | null) { setGrade(code); setChapter(null); }

  async function start(preset: typeof PRESETS[number]) {
    // Built-in questions: open the practice screen, no server needed
    // mode = quick / adaptive / exam (only "adaptive" changes how the questions are picked)
    if (USE_LOCAL_BANK) {
      router.push(`/practice-session?level=${level ?? ''}&n=${preset.n}&mode=${preset.key}&t=${Date.now()}` as any);
      return;
    }
    setBusy(preset.key);
    try {
      const token = await getToken();
      if (!token) {
        Alert.alert('Session expired', 'Please sign in again.');
        router.replace('/auth' as any);
        return;
      }
      const data = await quizApi.start('general', null, preset.n, preset.secs, { subject, grade, chapter });
      if (!data?.attempt?.id) throw new Error('Could not start exam');
      router.replace(`/exam/${data.attempt.id}?data=${encodeURIComponent(JSON.stringify(data))}` as any);
    } catch (err: any) {
      if (isSchoolRequiredError(err)) return; // the root layout opens the school code screen
      // 403 / 502 / 503 / 429: the server's text as it is. Only a sleeping or unreachable server gets "Try again".
      Alert.alert(
        'Error',
        err.message,
        isRetryable(err)
          ? [{ text: 'Cancel', style: 'cancel' }, { text: 'Try again', onPress: () => { void start(preset); } }]
          : undefined
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Practice</Text>
        <Text style={styles.subtitle}>
          {USE_LOCAL_BANK
            ? (showHelp
                ? 'Pick your level. After each question you see the right answer and the explanation in English and Hindi.'
                : 'Pick your level, then a session.')
            : 'Adaptive engine picks questions tuned to your level.'}
        </Text>

        {/* Level (built-in questions) */}
        {USE_LOCAL_BANK && (
          <>
            <Text style={styles.sectionTitle}>Level</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.topicScroll}>
              <Chip label={showCounts ? `All (${localTotal})` : 'All'} active={!level} onPress={() => setLevel(null)} />
              {localLevels.map(l => (
                <Chip key={l.code} label={showCounts ? `${l.label} (${l.count})` : l.label} active={level === l.code} onPress={() => setLevel(l.code)} />
              ))}
            </ScrollView>
          </>
        )}

        {/* Subject */}
        {!USE_LOCAL_BANK && (
          <>
            <Text style={styles.sectionTitle}>Subject</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.topicScroll}>
              <Chip label="All" active={!subject} onPress={() => pickSubject(null)} />
              {subjects.map(s => (
                <Chip key={s.code} label={s.name} active={subject === s.code} onPress={() => pickSubject(s.code)} />
              ))}
            </ScrollView>
            {catalogState === 'loading' && (
              <View style={styles.statusRow}>
                <ActivityIndicator size="small" color="#6366f1" />
                <Text style={styles.statusText}>Loading subjects... the first load can take 1-2 minutes.</Text>
              </View>
            )}
            {catalogState === 'error' && (
              <View style={styles.statusRow}>
                <Text style={styles.statusText}>
                  {catalogError || 'Could not load subjects. You can still practice "All".'}
                </Text>
                <TouchableOpacity onPress={loadCatalog}><Text style={styles.retry}>Retry</Text></TouchableOpacity>
              </View>
            )}
          </>
        )}

        {/* Class */}
        {!USE_LOCAL_BANK && grades.length > 0 && (
          <>
            <Text style={styles.sectionTitle}>Class</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.topicScroll}>
              <Chip label="All classes" active={!grade} onPress={() => pickGrade(null)} />
              {grades.map(g => (
                <Chip key={g.code} label={g.name} active={grade === g.code} onPress={() => pickGrade(g.code)} />
              ))}
            </ScrollView>
          </>
        )}

        {/* Chapter (only after a subject is picked, and only chapters with enough questions) */}
        {!USE_LOCAL_BANK && subject && chapters.length > 0 && (
          <>
            <Text style={styles.sectionTitle}>Chapter</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.topicScroll}>
              <Chip label="All chapters" active={!chapter} onPress={() => setChapter(null)} />
              {chapters.map(c => (
                <Chip key={c.code} label={`${c.name} (${c.count})`} active={chapter === c.code} onPress={() => setChapter(c.code)} />
              ))}
            </ScrollView>
          </>
        )}

        <Text style={styles.sectionTitle}>Pick a session</Text>
        {PRESETS.map(p => {
          const short = showCounts && available !== null && available < p.n;
          return (
            <TouchableOpacity
              key={p.key}
              style={[styles.presetCard, busy !== null && styles.presetCardDisabled]}
              disabled={busy !== null}
              onPress={() => start(p)}
            >
              <View style={styles.presetIcon}>
                {p.key === 'quick' ? <Zap size={22} color="#6366f1" /> :
                 p.key === 'adaptive' ? <Sparkles size={22} color="#6366f1" /> :
                 <BookOpen size={22} color="#6366f1" />}
              </View>
              <View style={styles.presetText}>
                <Text style={styles.presetTitle}>{showCounts ? p.title : withoutNumber(p.title)}</Text>
                <Text style={styles.presetDesc}>
                  {!showCounts
                    ? SHORT_DESC[p.key]
                    : USE_LOCAL_BANK ? (p.key === 'adaptive' ? `${p.n} questions · gets easier or harder with your answers` : `${p.n} questions`) : p.desc}
                </Text>
                {short && (
                  <Text style={styles.presetWarn}>
                    Only {available} question{available === 1 ? '' : 's'} available here
                  </Text>
                )}
              </View>
              {busy === p.key && <Text style={styles.loading}>...</Text>}
            </TouchableOpacity>
          );
        })}

        {busy !== null && (
          <Text style={styles.waitNote}>
            Loading questions... The first load can take 1-2 minutes. Please keep the app open.
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.topicChip, active && styles.topicChipActive]} onPress={onPress}>
      <Text style={[styles.topicText, active && styles.topicTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b', marginBottom: 4 },
  subtitle: { fontSize: 14, color: '#64748b', marginBottom: 20 },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 10 },
  topicScroll: { marginBottom: 20 },
  topicChip: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, marginRight: 8, backgroundColor: '#fff' },
  topicChipActive: { borderColor: '#6366f1', backgroundColor: '#6366f1' },
  topicText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  topicTextActive: { color: '#fff' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: -10, marginBottom: 16 },
  statusText: { fontSize: 12, color: '#64748b', flexShrink: 1 },
  retry: { fontSize: 12, fontWeight: '700', color: '#6366f1' },
  presetCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 10, gap: 14, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  presetCardDisabled: { opacity: 0.6 },
  presetIcon: { width: 44, height: 44, backgroundColor: '#eef2ff', borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  presetText: { flex: 1 },
  presetTitle: { fontSize: 15, fontWeight: '700', color: '#1e293b' },
  presetDesc: { fontSize: 12, color: '#64748b', marginTop: 2 },
  presetWarn: { fontSize: 11, color: '#d97706', marginTop: 2, fontWeight: '600' },
  loading: { color: '#6366f1', fontWeight: '700' },
  waitNote: { textAlign: 'center', color: '#64748b', fontSize: 12, marginTop: 8 },
});