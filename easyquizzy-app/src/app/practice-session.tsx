import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Check, ChevronLeft, X } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SpeakerButton } from '../components/speaker-button';
import { useAuth } from '../hooks/useAuth';
import { PracticeRecord, ReviewItem, savePractice, Tally } from '../lib/progress';
import { getQuestions, loadPack, PackQuestion, pickQuestions } from '../lib/question-bank';

// Practice with the questions that are built into the app (questions-data.ts, decrypted on the phone).
// One question at a time. The student TAPS an option (it is only highlighted, it can still be changed).
// The right answer is shown ONLY when the student presses "Show explanation": then the green/red marks, the
// "Correct answer" line and the explanation (English and Hindi) appear together.
// "Next" is always there: it keeps the tapped option as the answer and moves on (without showing the right answer).
// Nothing is sent to the server here (no points / streak for now).
//
// ADAPTIVE mode (mode=adaptive, the "Adaptive 20" card):
//   The questions of the chosen level are sorted by their difficulty (d) and cut into 5 bands:
//   1 Very easy, 2 Easy, 3 Medium, 4 Hard, 5 Very hard.   (it works with any scale of d, only the order matters)
//   You start at band 3. A correct answer moves the NEXT question one band up, a wrong answer one band down.
//   The band of every question is shown on the screen, and a line tells you what happens next.
//   If all the questions of a level have the same d, adaptive can not work there: a note says so and it runs as normal practice.

const BAND_NAMES = ['Very easy', 'Easy', 'Medium', 'Hard', 'Very hard'];
const BAND_COLORS = ['#0ea5e9', '#10b981', '#f59e0b', '#f97316', '#ef4444'];
const START_BAND = 2; // index 2 = Medium

type Shown = { q: PackQuestion; opts: { text: string; isCorrect: boolean }[]; band?: number };
type Move = 'up' | 'down' | 'top' | 'bottom';

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// the options are shuffled so the right answer is not always in the same place
function buildShown(q: PackQuestion, band?: number): Shown {
  const opts = shuffle(q.o.map((text, i) => ({ text, isCorrect: i === q.c })));
  return { q, opts, band };
}

// 5 bands from the easiest to the hardest. null = adaptive is not possible (all questions have the same difficulty).
function buildBands(pool: PackQuestion[]): PackQuestion[][] | null {
  if (pool.length < 2) return null;
  if (new Set(pool.map((q) => q.d)).size < 2) return null;
  const sorted = shuffle(pool).sort((a, b) => a.d - b.d); // shuffled first, so equal d are mixed
  const bands: PackQuestion[][] = [[], [], [], [], []];
  sorted.forEach((q, i) => bands[Math.min(4, Math.floor((i * 5) / sorted.length))].push(q));
  return bands;
}

// a question from the wanted band that was not shown yet; if that band is used up, the nearest band
function pickFromBand(bands: PackQuestion[][], want: number, used: Set<string>): { q: PackQuestion; band: number } | null {
  const order = [0, 1, -1, 2, -2, 3, -3, 4, -4];
  for (const off of order) {
    const b = want + off;
    if (b < 0 || b > 4) continue;
    const free = bands[b].filter((q) => !used.has(q.id));
    if (free.length > 0) return { q: free[Math.floor(Math.random() * free.length)], band: b };
  }
  return null;
}

// a new start (new "t") = a fresh run: the key makes React throw the old state away
export default function PracticeSession() {
  const params = useLocalSearchParams<{ t?: string }>();
  return <PracticeRun key={String(params.t ?? '')} />;
}

function PracticeRun() {
  const router = useRouter();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ level?: string; n?: string; t?: string; mode?: string }>();
  const level = params.level ? String(params.level) : null;   // PRE_A1, A1 ... or empty = all levels
  const n = Math.max(1, parseInt(String(params.n ?? '10'), 10) || 10);
  const modeParam = String(params.mode ?? '') || 'quick';     // quick / adaptive / exam
  const adaptiveWanted = modeParam === 'adaptive';

  const levelLabel = useMemo(() => {
    if (!level) return 'All levels';
    return loadPack().levels.find((l) => l.code === level)?.label ?? level;
  }, [level]);

  const pool = useMemo(() => getQuestions(level), [level]);
  const bands = useMemo(() => (adaptiveWanted ? buildBands(pool) : null), [adaptiveWanted, pool]);
  const adaptive = !!bands;
  const adaptiveUnavailable = adaptiveWanted && !bands && pool.length > 0;

  // Normal practice: all questions are picked at the start.
  // Adaptive: only the first one now; the next one is picked when you answer.
  const [items, setItems] = useState<Shown[]>(() => {
    if (bands) {
      const first = pickFromBand(bands, START_BAND, new Set());
      return first ? [buildShown(first.q, first.band)] : [];
    }
    return pickQuestions(level, n).map((q) => buildShown(q));
  });
  const total = adaptive ? Math.min(n, pool.length) : items.length;

  const [index, setIndex] = useState(0);
  // question number -> option the student has TAPPED but not checked yet (can still be changed)
  const [selected, setSelected] = useState<Record<number, number>>({});
  // question number -> option that is LOCKED as the real answer (after Show explanation or Next)
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [moves, setMoves] = useState<Record<number, Move>>({});       // question number -> what happens to the next question
  const [finished, setFinished] = useState(false);
  const [showExp, setShowExp] = useState<Record<number, boolean>>({});   // question number -> explanation opened
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});   // question number -> the right answer is shown
  const scrollRef = useRef<ScrollView>(null);

  const score = items.reduce((s, it, i) => s + (picked[i] !== undefined && it.opts[picked[i]]?.isCorrect ? 1 : 0), 0);

  function leave() {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/practice' as any);
  }

  // Tapping an option only highlights it. Nothing is revealed and the answer can still be changed.
  function choose(idx: number) {
    if (picked[index] !== undefined) return;   // already checked: locked
    setSelected((s) => ({ ...s, [index]: idx }));
  }

  // The tapped option becomes the final (locked) answer. Called by "Show explanation" and by "Next".
  // Returns true when the adaptive mode added the next question.
  function commitAnswer(idx: number): boolean {
    if (picked[index] !== undefined) return false;
    setPicked((p) => ({ ...p, [index]: idx }));

    // adaptive: decide the NEXT question now (only the first time this question is answered)
    if (adaptive && bands && index === items.length - 1 && items.length < total) {
      const correct = items[index].opts[idx].isCorrect;
      const curBand = items[index].band ?? START_BAND;
      const want = Math.max(0, Math.min(4, curBand + (correct ? 1 : -1)));
      const used = new Set(items.map((it) => it.q.id));
      const nxt = pickFromBand(bands, want, used);
      const move: Move = correct ? (want > curBand ? 'up' : 'top') : (want < curBand ? 'down' : 'bottom');
      setMoves((m) => ({ ...m, [index]: move }));
      if (nxt) {
        setItems((prev) => [...prev, buildShown(nxt.q, nxt.band)]);
        return true;
      }
    }
    return false;
  }

  // "Show explanation": locks the answer, shows the right answer + the explanation. Pressed again it hides / shows the explanation.
  function onExplanation() {
    if (!revealed[index]) {
      const idx = selected[index];
      if (picked[index] === undefined && idx === undefined) return;
      if (picked[index] === undefined) commitAnswer(idx);
      setRevealed((r) => ({ ...r, [index]: true }));
      setShowExp((e) => ({ ...e, [index]: true }));
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 200);
    } else {
      setShowExp((e) => ({ ...e, [index]: !e[index] }));
    }
  }

  // the result is saved once on the phone (Profile shows it later), then the result screen opens
  const savedRef = useRef(false);
  function finish(pk: Record<number, number> = picked) {
    if (!savedRef.current) {
      savedRef.current = true;
      const byLevel: Record<string, Tally> = {};
      const bySubject: Record<string, Tally> = {};
      const byTopic: Record<string, Tally> = {};
      let right = 0;
      let shown = 0;
      items.forEach((it, i) => {
        if (pk[i] === undefined) return;
        const ok = !!it.opts[pk[i]]?.isCorrect;
        shown += 1;
        if (ok) right += 1;
        const l = (byLevel[it.q.lv] = byLevel[it.q.lv] ?? { right: 0, shown: 0 });
        l.shown += 1;
        if (ok) l.right += 1;
        const s = (bySubject[it.q.sub] = bySubject[it.q.sub] ?? { right: 0, shown: 0 });
        s.shown += 1;
        if (ok) s.right += 1;
        // topic (Grammar, Spelling ...): only when the pack carries it
        if (it.q.ch) {
          const t = (byTopic[it.q.ch] = byTopic[it.q.ch] ?? { right: 0, shown: 0 });
          t.shown += 1;
          if (ok) t.right += 1;
        }
      });
      if (shown > 0) {
        // only answered questions go in the report (a skipped one has no "your answer" to show)
        const review: ReviewItem[] = items
          .map((it, i) => ({ it, i }))
          .filter(({ i }) => pk[i] !== undefined)
          .map(({ it, i }) => ({
            question: it.q.s,
            options: it.opts.map((o) => o.text),
            correctIndex: it.opts.findIndex((o) => o.isCorrect),
            selectedIndex: pk[i],
            en: it.q.en,
            hi: it.q.hi,
          }));
        const rec: PracticeRecord = {
          id: String(Date.now()),
          at: Date.now(),
          mode: modeParam,
          level,
          levelLabel,
          score: right,
          total: shown,
          path: adaptive ? items.map((it) => (it.band ?? 0) + 1) : undefined,
          byLevel,
          bySubject,
          byTopic: Object.keys(byTopic).length > 0 ? byTopic : undefined,
          review,
        };
        void savePractice(String(user?.id ?? 'guest'), rec);
      }
    }
    setFinished(true);
  }

  function next() {
    let len = items.length;
    let pk = picked;
    if (picked[index] === undefined) {
      // the tapped option is kept as the answer (the right answer is NOT shown)
      const idx = selected[index];
      if (idx === undefined) return;
      const added = commitAnswer(idx);
      pk = { ...picked, [index]: idx };
      if (added) len += 1;
    }
    if (index >= total - 1 || index >= len - 1) {
      finish(pk);
      return;
    }
    setIndex(index + 1);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }

  function prev() {
    if (index <= 0) return;
    setIndex(index - 1);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }

  function again() {
    router.replace(`/practice-session?level=${level ?? ''}&n=${n}&mode=${modeParam}&t=${Date.now()}` as any);
  }

  // no questions for this level
  if (items.length === 0) {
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
    const answeredCount = items.filter((_, i) => picked[i] !== undefined).length;
    const pct = answeredCount > 0 ? Math.round((score / answeredCount) * 100) : 0;

    // adaptive summary: the path of levels, and the score in every band that was visited
    const path = items.map((it) => (it.band ?? 0) + 1).join(' → ');
    const perBand = BAND_NAMES.map((name, b) => {
      const idxs = items.map((it, i) => i).filter((i) => items[i].band === b && picked[i] !== undefined);
      const right = idxs.filter((i) => items[i].opts[picked[i]]?.isCorrect).length;
      return { name, b, shown: idxs.length, right };
    }).filter((x) => x.shown > 0);
    const lastBand = items[items.length - 1]?.band;

    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <Stack.Screen options={{ headerShown: false }} />
        <ScrollView contentContainerStyle={styles.resultWrap}>
          <Text style={styles.resultLabel}>{levelLabel} · {adaptive ? 'Adaptive practice done' : 'Practice done'}</Text>
          <Text style={styles.resultScore}>{score} / {answeredCount}</Text>
          <Text style={styles.resultPct}>{pct}% correct</Text>

          {adaptive ? (
            <View style={styles.summaryCard}>
              <Text style={styles.summaryTitle}>How the difficulty moved in {levelLabel}</Text>
              <Text style={styles.summaryPath}>{path}</Text>
              <Text style={styles.summaryHint}>1 = Very easy · 3 = Medium · 5 = Very hard</Text>
              {lastBand !== undefined ? (
                <Text style={styles.summaryEnd}>You finished at: {BAND_NAMES[lastBand]}</Text>
              ) : null}
              <View style={styles.summaryDivider} />
              {perBand.map((x) => (
                <View key={x.b} style={styles.summaryRow}>
                  <View style={[styles.dot, { backgroundColor: BAND_COLORS[x.b] }]} />
                  <Text style={styles.summaryName}>{x.name}</Text>
                  <Text style={styles.summaryVal}>{x.right} / {x.shown} correct</Text>
                </View>
              ))}
            </View>
          ) : null}

          <TouchableOpacity style={[styles.primaryBtn, { marginTop: 28 }]} onPress={again}>
            <Text style={styles.primaryBtnText}>Practice again</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={leave}>
            <Text style={styles.secondaryBtnText}>Back to Practice</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const cur = items[index];
  const answered = picked[index] !== undefined;          // the answer is locked (Show explanation or Next was pressed)
  const hasSelection = selected[index] !== undefined;    // an option is tapped
  const isRevealed = !!revealed[index];                  // the right answer is shown
  const pickedCorrect = isRevealed && answered && cur.opts[picked[index]].isCorrect;
  const correctText = cur.opts.find((o) => o.isCorrect)?.text ?? '';
  const isLast = index >= total - 1;
  const move = moves[index];
  const canGoNext = hasSelection || answered;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* top bar */}
      <View style={styles.topBar}>
        <TouchableOpacity onPress={leave} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <ChevronLeft size={24} color="#475569" />
        </TouchableOpacity>
        <Text style={styles.topTitle}>{levelLabel}{adaptive ? ' · Adaptive' : ''}</Text>
        <Text style={styles.topScore}>{score} correct</Text>
      </View>

      <View style={styles.progressWrap}>
        <View style={styles.progressTop}>
          <Text style={styles.progressText}>Question {index + 1} of {total}</Text>
          {adaptive && cur.band !== undefined ? (
            <View style={[styles.bandBadge, { backgroundColor: BAND_COLORS[cur.band] }]}>
              <Text style={styles.bandBadgeText}>Difficulty {cur.band + 1}: {BAND_NAMES[cur.band]}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.progressBg}>
          <View style={[styles.progressFill, { width: `${((index + 1) / total) * 100}%` }]} />
        </View>
        {adaptiveUnavailable ? (
          <Text style={styles.noteText}>
            Adaptive is not possible for this level: all its questions have the same difficulty. Running as normal practice.
          </Text>
        ) : null}
      </View>

      <ScrollView ref={scrollRef} style={styles.flex} contentContainerStyle={styles.content}>
        <View style={styles.qCard}>
          <View style={styles.qRow}>
            <Text style={[styles.qText, styles.qTextFlex]}>{cur.q.s}</Text>
            <SpeakerButton text={cur.q.s} />
          </View>

          {cur.opts.map((o, idx) => {
            const isPicked = picked[index] === idx;
            const isSelected = !isRevealed && selected[index] === idx;   // tapped, right answer not shown yet: only highlighted
            const showCorrect = isRevealed && o.isCorrect;
            const showWrong = isRevealed && isPicked && !o.isCorrect;
            return (
              <TouchableOpacity
                key={idx}
                disabled={answered}
                onPress={() => choose(idx)}
                style={[
                  styles.option,
                  isSelected && styles.optionSelected,
                  showCorrect && styles.optionCorrect,
                  showWrong && styles.optionWrong,
                ]}
              >
                <Text style={styles.optionText}>{o.text}</Text>
                {showCorrect ? <Check size={18} color="#059669" /> : null}
                {showWrong ? <X size={18} color="#dc2626" /> : null}
              </TouchableOpacity>
            );
          })}
        </View>

        {/* appears as soon as an option is tapped; pressing it shows the right answer AND the explanation */}
        {hasSelection || answered ? (
          <TouchableOpacity style={styles.expBtn} onPress={onExplanation}>
            <Text style={styles.expBtnText}>
              {isRevealed && showExp[index] ? 'Hide explanation · व्याख्या छुपाएँ' : 'Show explanation · व्याख्या देखें'}
            </Text>
          </TouchableOpacity>
        ) : null}

        {isRevealed ? (
          <>
            {/* the right answer */}
            <View style={[styles.verdict, pickedCorrect ? styles.verdictOk : styles.verdictBad]}>
              <Text style={[styles.verdictTitle, pickedCorrect ? styles.okText : styles.badText]}>
                {pickedCorrect ? 'Correct!' : 'Not quite'}
              </Text>
              <Text style={styles.verdictLine}>Correct answer: <Text style={styles.verdictAnswer}>{correctText}</Text></Text>
            </View>

            {/* adaptive: what happens to the next question */}
            {adaptive && move ? (
              <View style={styles.moveBox}>
                <Text style={styles.moveText}>
                  {move === 'up' ? '⬆️  Next question will be harder' :
                   move === 'down' ? '⬇️  Next question will be easier' :
                   move === 'top' ? '🏆  You are already at the hardest level' :
                   'You are at the easiest level. Keep going!'}
                </Text>
              </View>
            ) : null}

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
              <View style={styles.qRow}>
                <View style={styles.qTextFlex}>
                  <Text style={styles.expLabel}>व्याख्या (हिंदी)</Text>
                  <Text style={styles.expText}>{cur.q.hi}</Text>
                </View>
                <SpeakerButton text={cur.q.hi} />
              </View>
            </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {/* bottom bar: always visible. Next keeps the tapped option as the answer and moves on. */}
      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.navBtn, styles.prevBtn, index === 0 && styles.prevBtnOff]}
          disabled={index === 0}
          onPress={prev}
        >
          <Text style={[styles.prevBtnText, index === 0 && styles.prevBtnTextOff]}>Previous</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.navBtn, styles.primaryBtn, !canGoNext && styles.primaryBtnOff]}
          disabled={!canGoNext}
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
  resultWrap: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  content: { padding: 20, paddingBottom: 24, width: '100%', maxWidth: 640, alignSelf: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  topTitle: { fontSize: 16, fontWeight: '800', color: '#1e293b' },
  topScore: { fontSize: 13, fontWeight: '700', color: '#6366f1' },
  progressWrap: { paddingHorizontal: 20, paddingBottom: 4, width: '100%', maxWidth: 640, alignSelf: 'center' },
  progressTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  progressText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  progressBg: { height: 6, backgroundColor: '#e2e8f0', borderRadius: 3 },
  progressFill: { height: 6, backgroundColor: '#6366f1', borderRadius: 3 },
  bandBadge: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  bandBadgeText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  noteText: { fontSize: 11, color: '#d97706', marginTop: 6, fontWeight: '600' },
  qCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginTop: 12, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  qRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  qTextFlex: { flex: 1 },
  qText: { fontSize: 16, fontWeight: '600', color: '#1e293b', marginBottom: 14, lineHeight: 22 },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 10, padding: 12, marginBottom: 8 },
  optionSelected: { borderColor: '#6366f1', backgroundColor: '#eef2ff' },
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
  moveBox: { marginTop: 10, backgroundColor: '#eef2ff', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1, borderColor: '#c7d2fe' },
  moveText: { fontSize: 14, fontWeight: '700', color: '#4338ca' },
  expBtn: { marginTop: 12, borderWidth: 1.5, borderColor: '#c7d2fe', backgroundColor: '#eef2ff', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  expBtnText: { color: '#4f46e5', fontWeight: '700', fontSize: 14 },
  expCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginTop: 12, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  expLabel: { fontSize: 11, fontWeight: '800', color: '#6366f1', marginBottom: 6 },
  expText: { fontSize: 14, color: '#334155', lineHeight: 21 },
  expDivider: { height: 1, backgroundColor: '#e2e8f0', marginVertical: 12 },
  footer: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12, backgroundColor: '#f8fafc', borderTopWidth: 1, borderTopColor: '#e2e8f0', width: '100%', maxWidth: 640, alignSelf: 'center' },
  navBtn: { flex: 1, paddingHorizontal: 0 },
  prevBtn: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#c7d2fe', borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  prevBtnOff: { opacity: 0.5 },
  prevBtnText: { color: '#6366f1', fontWeight: '700', fontSize: 15 },
  prevBtnTextOff: { color: '#94a3b8' },
  primaryBtn: { backgroundColor: '#6366f1', borderRadius: 14, paddingVertical: 15, paddingHorizontal: 32, alignItems: 'center' },
  primaryBtnOff: { backgroundColor: '#c7d2fe' },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  secondaryBtn: { marginTop: 12, paddingVertical: 12, paddingHorizontal: 24 },
  secondaryBtnText: { color: '#6366f1', fontWeight: '700', fontSize: 14 },
  emptyText: { color: '#64748b', fontSize: 14, marginBottom: 16, textAlign: 'center' },
  resultLabel: { fontSize: 14, color: '#64748b', marginBottom: 8, textAlign: 'center' },
  resultScore: { fontSize: 48, fontWeight: '800', color: '#6366f1' },
  resultPct: { fontSize: 16, color: '#475569', marginTop: 4 },
  summaryCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginTop: 20, width: '100%', maxWidth: 420, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  summaryTitle: { fontSize: 13, fontWeight: '800', color: '#64748b', marginBottom: 8 },
  summaryPath: { fontSize: 18, fontWeight: '800', color: '#1e293b', lineHeight: 26 },
  summaryHint: { fontSize: 11, color: '#94a3b8', marginTop: 4 },
  summaryEnd: { fontSize: 14, fontWeight: '700', color: '#4338ca', marginTop: 8 },
  summaryDivider: { height: 1, backgroundColor: '#e2e8f0', marginVertical: 12 },
  summaryRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 8 },
  summaryName: { flex: 1, fontSize: 14, color: '#334155', fontWeight: '600' },
  summaryVal: { fontSize: 13, color: '#475569' },
});