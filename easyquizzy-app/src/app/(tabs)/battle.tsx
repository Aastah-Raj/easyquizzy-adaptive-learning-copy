import { useRouter } from 'expo-router';
import { Check, ChevronDown, Swords } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ApiError, battleApi, isSchoolRequiredError, quizApi } from '../../lib/api';

type CatalogItem = { code: string; name: string; count: number };
type Catalog = { subjects: CatalogItem[] };
type Option = { value: string; label: string };

// "Find opponent" is greyed out and can not be tapped (for now). Set to true to bring it back.
const FIND_OPPONENT_ENABLED = false;

// Same rule as Practice: 1 = show every subject that has any question.
// (A subject with few questions gives a shorter match: the room uses as many as exist.)
const MIN_QUESTIONS_FOR_SUBJECT = 1;

// "General" = any subject (the backend treats it as "no subject filter").
const ANY_SUBJECT = 'General';

// 0 = any level. No Level 5: the bank has only 2 such questions.
const DIFFICULTIES: Option[] = [
  { value: '0', label: 'Any' },
  { value: '1', label: 'Level 1' },
  { value: '2', label: 'Level 2' },
  { value: '3', label: 'Level 3' },
  { value: '4', label: 'Level 4' },
];
const QUESTION_COUNTS: Option[] = [3, 5, 7, 10].map(n => ({ value: String(n), label: String(n) }));

// A "Try again" button makes sense when the server was asleep / not reachable (503, 504, no network, timeout).
// NOT for 502 ("not set up for your school"), 403 (school not active) or 429 (too many attempts): shown as the server wrote them.
function isRetryable(e: unknown): boolean {
  return e instanceof ApiError && (e.kind === 'network' || e.kind === 'timeout' || e.status === 503 || e.status === 504);
}

export default function Battle() {
  const router = useRouter();
  const [topic, setTopic] = useState<string>(ANY_SUBJECT);   // subject CODE, e.g. HISTORY
  const [difficulty, setDifficulty] = useState<number>(0);
  const [num, setNum] = useState<number>(5);
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [catalogError, setCatalogError] = useState('');  // the server's own text (403, 502, 503, 429), '' = use the default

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
  useEffect(() => { loadCatalog(); }, []);

  const subjects = (catalog?.subjects ?? [])
    .filter(s => s.count >= MIN_QUESTIONS_FOR_SUBJECT)
    .sort((a, b) => b.count - a.count);
  const subjectOptions: Option[] = [
    { value: ANY_SUBJECT, label: 'Any subject' },
    ...subjects.map(s => ({ value: s.code, label: s.name })),
  ];

  async function findMatch() {
    if (!FIND_OPPONENT_ENABLED) return;
    setBusy(true);
    try {
      const data = await battleApi.join(topic, difficulty, num);
      if (!data?.room_id) throw new Error('Could not create the match');
      router.push(`/battle-room/${data.room_id}` as any);
    } catch (err: any) {
      if (isSchoolRequiredError(err)) return; // the root layout opens the school code screen
      // 403 / 502 / 503 / 429: the server's text as it is. Only a sleeping or unreachable server gets "Try again".
      Alert.alert(
        'Error',
        err.message,
        isRetryable(err)
          ? [{ text: 'Cancel', style: 'cancel' }, { text: 'Try again', onPress: () => { void findMatch(); } }]
          : undefined
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Swords size={28} color="#6366f1" />
          <View style={styles.headerText}>
            <Text style={styles.title}>Battle</Text>
            <Text style={styles.subtitle}>Real-time 1v1 — the higher score wins.</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Dropdown label="Subject" value={topic} options={subjectOptions} onChange={setTopic} />
          {catalogState === 'loading' && (
            <View style={styles.statusRow}>
              <ActivityIndicator size="small" color="#6366f1" />
              <Text style={styles.statusText}>Loading subjects... the first load can take 1-2 minutes.</Text>
            </View>
          )}
          {catalogState === 'error' && (
            <View style={styles.statusRow}>
              <Text style={styles.statusText}>
                {catalogError || 'Could not load subjects. "Any subject" still works.'}
              </Text>
              <TouchableOpacity onPress={loadCatalog}><Text style={styles.retry}>Retry</Text></TouchableOpacity>
            </View>
          )}

          <Dropdown label="Difficulty" value={String(difficulty)} options={DIFFICULTIES} onChange={v => setDifficulty(Number(v))} />
          <Dropdown label="Questions" value={String(num)} options={QUESTION_COUNTS} onChange={v => setNum(Number(v))} />

          <TouchableOpacity
            style={[styles.findBtn, busy && styles.findBtnDisabled, !FIND_OPPONENT_ENABLED && styles.findBtnOff]}
            disabled={busy || !FIND_OPPONENT_ENABLED}
            onPress={findMatch}
          >
            <Swords size={18} color="#fff" />
            <Text style={styles.findBtnText}>{busy ? 'Finding...' : 'Find opponent'}</Text>
          </TouchableOpacity>
        </View>

        {busy && (
          <Text style={styles.waitNote}>
            Setting up your match... The first load can take 1-2 minutes. Please keep the app open.
          </Text>
        )}

        <Text style={styles.schoolHint}>You play against students of your school.</Text>
        <Text style={styles.hintTight}>We'll match you with the next quizzer queueing for the same subject & level.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

// A dropdown: tap the field, pick one option from the popup list.
function Dropdown({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find(o => o.value === value)?.label ?? '';

  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <TouchableOpacity style={[styles.field, open && styles.fieldOpen]} onPress={() => setOpen(true)}>
        <Text style={styles.fieldText}>{current}</Text>
        <ChevronDown size={18} color="#64748b" />
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          {/* tapping outside the list closes it */}
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setOpen(false)} />
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>{label}</Text>
            <ScrollView>
              {options.map(o => {
                const selected = o.value === value;
                return (
                  <TouchableOpacity
                    key={o.value}
                    style={[styles.row, selected && styles.rowSelected]}
                    onPress={() => { onChange(o.value); setOpen(false); }}
                  >
                    <Text style={[styles.rowText, selected && styles.rowTextSelected]}>{o.label}</Text>
                    {selected && <Check size={18} color="#6366f1" />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 20, paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 },
  headerText: { flex: 1 },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b' },
  subtitle: { fontSize: 13, color: '#64748b' },
  card: { backgroundColor: '#fff', borderRadius: 20, padding: 20, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  label: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 8, marginTop: 16 },
  field: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 14, backgroundColor: '#fff' },
  fieldOpen: { borderColor: '#6366f1' },
  fieldText: { fontSize: 15, color: '#1e293b', fontWeight: '600', flexShrink: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  sheet: { backgroundColor: '#fff', borderRadius: 18, paddingVertical: 8, maxHeight: '65%' },
  sheetTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 14 },
  rowSelected: { backgroundColor: '#eef2ff' },
  rowText: { fontSize: 15, color: '#1e293b' },
  rowTextSelected: { color: '#6366f1', fontWeight: '700' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  statusText: { fontSize: 12, color: '#64748b', flexShrink: 1 },
  retry: { fontSize: 12, fontWeight: '700', color: '#6366f1' },
  findBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#6366f1', borderRadius: 14, paddingVertical: 16, marginTop: 24, gap: 8 },
  findBtnDisabled: { backgroundColor: '#c7d2fe' },
  findBtnOff: { backgroundColor: '#cbd5e1' },
  findBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  waitNote: { textAlign: 'center', color: '#64748b', fontSize: 12, marginTop: 12 },
  schoolHint: { textAlign: 'center', color: '#6366f1', fontSize: 12, fontWeight: '600', marginTop: 16 },
  hintTight: { textAlign: 'center', color: '#94a3b8', fontSize: 12, marginTop: 6 },
});