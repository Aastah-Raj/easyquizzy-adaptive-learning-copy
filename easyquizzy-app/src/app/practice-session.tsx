import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Check, ChevronLeft, X } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SpeakerButton } from '../components/speaker-button';
import { loadPack, PackQuestion, pickQuestions } from '../lib/question-bank';

// Practice with the questions that are built into the app (questions-data.ts, decrypted on the phone).
// One question at a time. After you tap an option you see the right answer and the explanation in English and Hindi.
// Nothing is sent to the server here (no XP / streak for now).

type Shown = { q: PackQuestion; opts: { text: string; isCorrect: boolean }[] };

// the options are shuffled so the right answer is not always in the same place
function buildShown(q: PackQuestion): Shown {
  const opts = q.o.map((text, i) => ({ text, isCorrect: i === q.c }));
  for (let i = opts.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [opts[i], opts[j]] = [opts[j], opts[i]];
  }
  return { q, opts };
}

export default function PracticeSession() {
  const router = useRouter();
  const params = useLocalSearchParams<{ level?: string; n?: string; t?: string }>();
  const level = params.level ? String(params.level) : null;   // PRE_A1, A1 ... or empty = all levels
  const n = Math.max(1, parseInt(String(params.n ?? '10'), 10) || 10);
  const t = String(params.t ?? '');                            // changes on every start, so a new set is picked

  const levelLabel = useMemo(() => {
    if (!level) return 'All levels';
    return loadPack().levels.find((l) => l.code === level)?.label ?? level;
  }, [level]);

  const items: Shown[] = useMemo(() => pickQuestions(level, n).map(buildShown), [level, n, t]);

  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<Record<number, number>>({});   // question number -> index of the tapped option
  const [finished, setFinished] = useState(false);
  const [showExp, setShowExp] = useState<Record<number, boolean>>({});   // question number -> explanation opened
  const scrollRef = useRef<ScrollView>(null);

  const total = items.length;
  const score = items.reduce((s, it, i) => s + (picked[i] !== undefined && it.opts[picked[i]]?.isCorrect ? 1 : 0), 0);

  function leave() {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/practice' as any);
  }

  function next() {
    if (index >= total - 1) {
      setFinished(true);
      return;
    }
    setIndex(index + 1);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }

  function again() {
    router.replace(`/practice-session?level=${level ?? ''}&n=${n}&t=${Date.now()}` as any);
  }

  // no questions for this level
  if (total === 0) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.center}>
          <Text style={styles.emptyText}>No questions for this level yet.</Text>
          <TouchableOpacity style={styles.primaryBtn} onPress={leave}>
            <Text style={styles.primaryBtnText}>Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // result
  if (finished) {
    const pct = Math.round((score / total) * 100);
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.center}>
          <Text style={styles.resultLabel}>{levelLabel} · Practice done</Text>
          <Text style={styles.resultScore}>{score} / {total}</Text>
          <Text style={styles.resultPct}>{pct}% correct</Text>
          <TouchableOpacity style={[styles.primaryBtn, { marginTop: 28 }]} onPress={again}>
            <Text style={styles.primaryBtnText}>Practice again</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={leave}>
            <Text style={styles.secondaryBtnText}>Back to Practice</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const cur = items[index];
  const answered = picked[index] !== undefined;
  const pickedCorrect = answered && cur.opts[picked[index]].isCorrect;
  const correctText = cur.opts.find((o) => o.isCorrect)?.text ?? '';
  const isLast = index >= total - 1;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* top bar */}
      <View style={styles.topBar}>
        <TouchableOpacity onPress={leave} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <ChevronLeft size={24} color="#475569" />
        </TouchableOpacity>
        <Text style={styles.topTitle}>{levelLabel}</Text>
        <Text style={styles.topScore}>{score} correct</Text>
      </View>

      <View style={styles.progressWrap}>
        <Text style={styles.progressText}>Question {index + 1} of {total}</Text>
        <View style={styles.progressBg}>
          <View style={[styles.progressFill, { width: `${((index + 1) / total) * 100}%` }]} />
        </View>
      </View>

      <ScrollView ref={scrollRef} style={styles.flex} contentContainerStyle={styles.content}>
        <View style={styles.qCard}>
          <View style={styles.qRow}>
            <Text style={[styles.qText, styles.qTextFlex]}>{cur.q.s}</Text>
            <SpeakerButton text={cur.q.s} />
          </View>

          {cur.opts.map((o, idx) => {
            const isPicked = picked[index] === idx;
            const showCorrect = answered && o.isCorrect;
            const showWrong = answered && isPicked && !o.isCorrect;
            return (
              <TouchableOpacity
                key={idx}
                disabled={answered}
                onPress={() => setPicked((p) => ({ ...p, [index]: idx }))}
                style={[styles.option, showCorrect && styles.optionCorrect, showWrong && styles.optionWrong]}
              >
                <Text style={styles.optionText}>{o.text}</Text>
                {showCorrect ? <Check size={18} color="#059669" /> : null}
                {showWrong ? <X size={18} color="#dc2626" /> : null}
              </TouchableOpacity>
            );
          })}
        </View>

        {answered ? (
          <>
            {/* the right answer, shown right under the options */}
            <View style={[styles.verdict, pickedCorrect ? styles.verdictOk : styles.verdictBad]}>
              <Text style={[styles.verdictTitle, pickedCorrect ? styles.okText : styles.badText]}>
                {pickedCorrect ? 'Correct!' : 'Not quite'}
              </Text>
              <Text style={styles.verdictLine}>Correct answer: <Text style={styles.verdictAnswer}>{correctText}</Text></Text>
            </View>

            {/* The explanation stays hidden until the student taps the button */}
            <TouchableOpacity
              style={styles.expBtn}
              onPress={() => setShowExp((e) => ({ ...e, [index]: !e[index] }))}
            >
              <Text style={styles.expBtnText}>
                {showExp[index] ? 'Hide explanation · व्याख्या छुपाएँ' : 'Show explanation · व्याख्या देखें'}
              </Text>
            </TouchableOpacity>

            {/* explanation in English and Hindi */}
            {showExp[index] ? (
            <View style={styles.expCard}>
              <View style={styles.qRow}>
                <View style={styles.qTextFlex}>
                  <Text style={styles.expLabel}>Explanation (English)</Text>
                  <Text style={styles.expText}>{cur.q.en}</Text>
                </View>
                <SpeakerButton text={cur.q.en} />
              </View>
              <View style={styles.expDivider} />
              <Text style={styles.expLabel}>व्याख्या (हिंदी)</Text>
              <Text style={styles.expText}>{cur.q.hi}</Text>
            </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {/* bottom bar: always visible */}
      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.primaryBtn, !answered && styles.primaryBtnOff]}
          disabled={!answered}
          onPress={next}
        >
          <Text style={styles.primaryBtnText}>{isLast ? 'See result' : 'Next'}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  content: { padding: 20, paddingBottom: 24, width: '100%', maxWidth: 640, alignSelf: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  topTitle: { fontSize: 16, fontWeight: '800', color: '#1e293b' },
  topScore: { fontSize: 13, fontWeight: '700', color: '#6366f1' },
  progressWrap: { paddingHorizontal: 20, paddingBottom: 4, width: '100%', maxWidth: 640, alignSelf: 'center' },
  progressText: { fontSize: 12, fontWeight: '600', color: '#64748b', marginBottom: 6 },
  progressBg: { height: 6, backgroundColor: '#e2e8f0', borderRadius: 3 },
  progressFill: { height: 6, backgroundColor: '#6366f1', borderRadius: 3 },
  qCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginTop: 12, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  qRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  qTextFlex: { flex: 1 },
  qText: { fontSize: 16, fontWeight: '600', color: '#1e293b', marginBottom: 14, lineHeight: 22 },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 10, padding: 12, marginBottom: 8 },
  optionCorrect: { borderColor: '#10b981', backgroundColor: '#d1fae5' },
  optionWrong: { borderColor: '#ef4444', backgroundColor: '#fee2e2' },
  optionText: { fontSize: 14, color: '#1e293b', flex: 1 },
  verdict: { borderRadius: 12, padding: 14, marginTop: 12, borderWidth: 1 },
  verdictOk: { backgroundColor: '#ecfdf5', borderColor: '#a7f3d0' },
  verdictBad: { backgroundColor: '#fef2f2', borderColor: '#fecaca' },
  verdictTitle: { fontSize: 15, fontWeight: '800', marginBottom: 4 },
  okText: { color: '#059669' },
  badText: { color: '#dc2626' },
  verdictLine: { fontSize: 14, color: '#334155' },
  verdictAnswer: { fontWeight: '800', color: '#1e293b' },
  expBtn: { marginTop: 12, borderWidth: 1.5, borderColor: '#c7d2fe', backgroundColor: '#eef2ff', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  expBtnText: { color: '#4f46e5', fontWeight: '700', fontSize: 14 },
  expCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginTop: 12, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  expLabel: { fontSize: 11, fontWeight: '800', color: '#6366f1', marginBottom: 6 },
  expText: { fontSize: 14, color: '#334155', lineHeight: 21 },
  expDivider: { height: 1, backgroundColor: '#e2e8f0', marginVertical: 12 },
  footer: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12, backgroundColor: '#f8fafc', borderTopWidth: 1, borderTopColor: '#e2e8f0', width: '100%', maxWidth: 640, alignSelf: 'center' },
  primaryBtn: { backgroundColor: '#6366f1', borderRadius: 14, paddingVertical: 15, paddingHorizontal: 32, alignItems: 'center' },
  primaryBtnOff: { backgroundColor: '#c7d2fe' },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  secondaryBtn: { marginTop: 12, paddingVertical: 12, paddingHorizontal: 24 },
  secondaryBtnText: { color: '#6366f1', fontWeight: '700', fontSize: 14 },
  emptyText: { color: '#64748b', fontSize: 14, marginBottom: 16, textAlign: 'center' },
  resultLabel: { fontSize: 14, color: '#64748b', marginBottom: 8 },
  resultScore: { fontSize: 48, fontWeight: '800', color: '#6366f1' },
  resultPct: { fontSize: 16, color: '#475569', marginTop: 4 },
});