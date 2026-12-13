import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SpeakerButton } from '../../components/speaker-button';
import { useAuth } from '../../hooks/useAuth';
import { ApiError, gkApi, isSchoolRequiredError } from '../../lib/api';
import { POINTS_NAME } from '../../lib/labels';

// correct_index / explanation are NOT sent before you submit (so nobody can read the answers
// from the network). They arrive in the submit response (or with the questions if you already played).
type GKQuestion = { id: string; question: string; options: string[]; correct_index?: number; explanation?: string | null; category: string };
type ReviewItem = { question_id: string; correct_index: number; explanation: string | null };
type NewBadge = { code: string; name: string; description?: string; icon?: string };
type DailySet = { id: string; set_date: string; brief: string | null };

// A "Try again" button makes sense when the server was asleep / not reachable (503, 504, no network, timeout).
// NOT for 502 ("not set up for your school"), 403 (school not active) or 429 (too many attempts): shown as the server wrote them.
function isRetryable(e: unknown): boolean {
  return e instanceof ApiError && (e.kind === 'network' || e.kind === 'timeout' || e.status === 503 || e.status === 504);
}

export default function GK() {
  const { user } = useAuth();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');   // the server's text (403, 502, 503, 429...), '' = no error
  const [set, setSet] = useState<DailySet | null>(null);
  const [questions, setQuestions] = useState<GKQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<{ score: number; total: number; xp_earned: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [noSchool, setNoSchool] = useState(false);   // the student has no school: the daily English quiz belongs to a school

  // NEW: one question at a time (Previous / Next)
  const [current, setCurrent] = useState(0);
  const scrollRef = useRef<ScrollView>(null);

  // NEW: badge popup state
  const [newBadges, setNewBadges] = useState<NewBadge[]>([]);
  const [showBadges, setShowBadges] = useState(false);

  // Daily GK is the student's school's own set (one per school per day); the call itself did not change.
  async function load() {
    setLoading(true);
    setLoadError('');
    setNoSchool(false);
    // A fresh start: nothing of the previous quiz (another school, another day) may stay on the screen
    setAnswers({});
    setSubmitted(false);
    setResult(null);
    setCurrent(0);
    try {
      const data = await gkApi.getToday();
      setSet(data.set ?? null);
      setQuestions(data.questions ?? []);
      setCurrent(0);
      if (data.previous_attempt) {
        setSubmitted(true);
        setResult({ score: data.previous_attempt.score, total: data.previous_attempt.total, xp_earned: 0 });
        const ansMap: Record<string, number> = {};
        for (const a of data.previous_attempt.answers ?? []) ansMap[a.question_id] = a.selected_index;
        setAnswers(ansMap);
      }
    } catch (err: unknown) {
      setSet(null);
      setQuestions([]);
      // "Please choose your school first." -> the student has no school: show the school message
      if (isSchoolRequiredError(err)) {
        setNoSchool(true);
      } else {
        setLoadError(err instanceof Error ? err.message : 'Could not load the quiz. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [user?.id, user?.school_id]);

  // NEW: go to another question and start at the top of it
  function goTo(i: number) {
    if (i < 0 || i >= questions.length) return;
    setCurrent(i);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }

  async function submit() {
    if (!set || submitting) return;
    setSubmitting(true);
    const payload = Object.entries(answers).map(([question_id, selected_index]) => ({ question_id, selected_index }));
    try {
      const data = await gkApi.submit(set.id, payload);
      setSubmitted(true);
      setResult({ score: data.score, total: data.total, xp_earned: data.xp_earned });

      // the server now sends the correct answers + explanations here, after the answers are locked in
      const rv: Record<string, ReviewItem> = {};
      for (const r of (data.review ?? []) as ReviewItem[]) rv[r.question_id] = r;
      setQuestions(qs => qs.map(q => (rv[q.id] ? { ...q, correct_index: rv[q.id].correct_index, explanation: rv[q.id].explanation } : q)));

      // NEW: if backend sent new badges, show the popup; otherwise the old alert
      const earned: NewBadge[] = Array.isArray(data.new_badges) ? data.new_badges : [];
      if (earned.length > 0) {
        setNewBadges(earned);
        setShowBadges(true);
      } else {
        Alert.alert('🎉 Done!', `+${data.xp_earned} ${POINTS_NAME} earned!`);
      }
    } catch (err: any) {
      if (isSchoolRequiredError(err)) return; // the root layout opens the school code screen
      // 403 / 502 / 503 / 429: the server's text as it is. Only a sleeping or unreachable server gets "Try again".
      Alert.alert(
        'Error',
        err.message,
        isRetryable(err)
          ? [{ text: 'Cancel', style: 'cancel' }, { text: 'Try again', onPress: () => { void submit(); } }]
          : undefined
      );
    } finally {
      setSubmitting(false);
    }
  }

  // NEW: "Finish exam" can be pressed from ANY question. If some questions are not answered, ask first.
  function confirmFinish() {
    if (submitted || submitting) return;
    const left = questions.length - Object.keys(answers).length;
    Alert.alert(
      'Finish exam?',
      left > 0
        ? `${left} question${left === 1 ? ' is' : 's are'} not answered. Submit anyway? You cannot change your answers after this.`
        : 'Submit your answers? You cannot change them after this.',
      [
        { text: 'Keep going', style: 'cancel' },
        { text: 'Submit', onPress: () => { void submit(); } },
      ]
    );
  }

  // NEW: way out of the screen after the exam is done
  function backToHome() {
    router.replace('/(tabs)' as any);
  }

  if (loading) return <View style={styles.center}><Text>Loading...</Text></View>;

  const hasQuiz = !!set && questions.length > 0;
  const total = questions.length;
  const q = hasQuiz ? questions[Math.min(current, total - 1)] : null;
  const isFirst = current === 0;
  const isLast = current >= total - 1;
  const answeredCount = Object.keys(answers).length;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* NEW: New badge popup */}
      <Modal visible={showBadges} transparent animationType="fade" onRequestClose={() => setShowBadges(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>New badge!</Text>
            {newBadges.map(b => (
              <View key={b.code} style={styles.modalBadgeRow}>
                <Text style={styles.modalEmoji}>{b.icon ?? '🏅'}</Text>
                <Text style={styles.modalBadge}>{b.name}</Text>
                {!!b.description && <Text style={styles.modalDesc}>{b.description}</Text>}
              </View>
            ))}
            {result && result.xp_earned > 0 && (
              <Text style={styles.modalXp}>+{result.xp_earned} {POINTS_NAME} earned</Text>
            )}
            <TouchableOpacity style={styles.modalBtn} onPress={() => setShowBadges(false)}>
              <Text style={styles.modalBtnText}>Awesome!</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Header (stays on top, only the question below it scrolls) */}
      <View style={styles.headerWrap}>
        <Text style={styles.title}>English Proficiency</Text>
        <Text style={styles.subtitle}>{set ? new Date(set.set_date).toDateString() : 'No quiz yet'}</Text>
      </View>

      {noSchool ? (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.schoolBox}>
            <Text style={styles.schoolTitle}>Join your school to use this</Text>
            <Text style={styles.schoolText}>
              The English quiz is not available without a school right now. Add your school with its school code and the quiz
              will show up here. Practice works without a school.
            </Text>
            <TouchableOpacity style={styles.schoolBtn} onPress={() => router.push('/school' as any)}>
              <Text style={styles.schoolBtnText}>Add my school</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      ) : loadError ? (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{loadError}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={load}>
              <Text style={styles.retryBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      ) : !hasQuiz || !q ? (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No quiz available yet. Check back soon!</Text>
          </View>
        </ScrollView>
      ) : (
        <>
          {user?.school_id === null ? (
            <View style={styles.noteBanner}>
              <Text style={styles.noteBannerText}>
                This is the general English quiz. Add your school in Profile to get your own school's quiz.
              </Text>
            </View>
          ) : null}

          {/* Progress */}
          <View style={styles.progressWrap}>
            <View style={styles.progressTop}>
              <Text style={styles.progressText}>Question {current + 1} of {total}</Text>
              <Text style={styles.progressText}>{answeredCount}/{total} answered</Text>
            </View>
            <View style={styles.progressBg}>
              <View style={[styles.progressFill, { width: `${((current + 1) / total) * 100}%` }]} />
            </View>
          </View>

          {/* ONE question at a time */}
          <ScrollView ref={scrollRef} style={styles.flex} contentContainerStyle={styles.content}>
            {set?.brief && current === 0 && (
              <View style={styles.brief}>
                <Text style={styles.briefTitle}>Today's Brief</Text>
                <Text style={styles.briefText}>{set.brief}</Text>
              </View>
            )}

            {result && (
              <View style={styles.result}>
                <Text style={styles.resultLabel}>Your score</Text>
                <Text style={styles.resultScore}>{result.score} / {result.total}</Text>
                {result.xp_earned > 0 && <Text style={styles.resultXp}>+{result.xp_earned} {POINTS_NAME} earned</Text>}
              </View>
            )}

            {(() => {
              const selected = answers[q.id];
              return (
                <View key={q.id} style={styles.qCard}>
                  <Text style={styles.qCategory}>{q.category} · Q{current + 1}</Text>
                  <View style={styles.qRow}>
                    <Text style={[styles.qText, styles.qTextFlex]}>{q.question}</Text>
                    <SpeakerButton text={q.question} />
                  </View>
                  {q.options.map((opt, idx) => {
                    const isSel = selected === idx;
                    const known = submitted && q.correct_index !== undefined;
                    const isCorrect = known && idx === q.correct_index;
                    const isWrong = known && isSel && idx !== q.correct_index;
                    return (
                      <TouchableOpacity
                        key={idx}
                        disabled={submitted}
                        onPress={() => setAnswers(a => ({ ...a, [q.id]: idx }))}
                        style={[styles.option, isCorrect && styles.optionCorrect, isWrong && styles.optionWrong, isSel && !submitted && styles.optionSelected]}
                      >
                        <Text style={styles.optionText}>{opt}</Text>
                      </TouchableOpacity>
                    );
                  })}
                  {submitted && q.explanation && (
                    <View style={styles.qRow}>
                      <Text style={[styles.explanation, styles.qTextFlex]}>💡 {q.explanation}</Text>
                      <SpeakerButton text={q.explanation} />
                    </View>
                  )}
                </View>
              );
            })()}
          </ScrollView>

          {/* Fixed bottom bar: always visible, sits right above the tab bar (the tab bar already handles the phone's bottom buttons) */}
          <View style={styles.footer}>
            {/* Row 1: Previous / Next (Next is greyed on the last question) */}
            <View style={styles.navRow}>
              <TouchableOpacity
                style={[styles.navBtn, styles.prevBtn, isFirst && styles.navBtnDisabled]}
                disabled={isFirst}
                onPress={() => goTo(current - 1)}
              >
                <Text style={[styles.prevBtnText, isFirst && styles.navBtnTextDisabled]}>Previous</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.navBtn, styles.nextBtn, isLast && styles.nextBtnDisabled]}
                disabled={isLast}
                onPress={() => goTo(current + 1)}
              >
                <Text style={styles.nextBtnText}>Next</Text>
              </TouchableOpacity>
            </View>

            {/* Row 2: Finish exam (before submit) / Back to Home (after submit). Visible on EVERY question. */}
            {!submitted ? (
              <TouchableOpacity
                style={[styles.finishBtn, (submitting || answeredCount === 0) && styles.finishBtnDisabled]}
                disabled={submitting || answeredCount === 0}
                onPress={confirmFinish}
              >
                <Text style={styles.finishBtnText}>
                  {submitting ? 'Submitting...' : `Finish exam (${answeredCount}/${total} answered)`}
                </Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={styles.finishBtn} onPress={backToHome}>
                <Text style={styles.finishBtnText}>Back to Home</Text>
              </TouchableOpacity>
            )}
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  flex: { flex: 1 },
  // maxWidth keeps the card readable on tablets; on phones it is simply the full width
  content: { padding: 20, paddingBottom: 24, width: '100%', maxWidth: 640, alignSelf: 'center' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  headerWrap: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, width: '100%', maxWidth: 640, alignSelf: 'center' },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b', marginBottom: 4 },
  subtitle: { fontSize: 14, color: '#64748b', marginBottom: 4 },
  progressWrap: { paddingHorizontal: 20, paddingBottom: 4, width: '100%', maxWidth: 640, alignSelf: 'center' },
  progressTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  progressText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  progressBg: { height: 6, backgroundColor: '#e2e8f0', borderRadius: 3 },
  progressFill: { height: 6, backgroundColor: '#6366f1', borderRadius: 3 },
  schoolBox: { backgroundColor: '#eef2ff', borderWidth: 1, borderColor: '#c7d2fe', borderRadius: 16, padding: 20, alignItems: 'center' },
  schoolTitle: { fontSize: 16, fontWeight: '800', color: '#1e293b', marginBottom: 8, textAlign: 'center' },
  schoolText: { fontSize: 13, color: '#475569', lineHeight: 20, textAlign: 'center', marginBottom: 16 },
  schoolBtn: { backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 28 },
  schoolBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  noteBanner: { marginHorizontal: 20, marginBottom: 8, backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, width: '100%', maxWidth: 600, alignSelf: 'center' },
  noteBannerText: { fontSize: 12, color: '#92400e', lineHeight: 17 },
  empty: { padding: 40, alignItems: 'center' },
  emptyText: { color: '#94a3b8', textAlign: 'center' },
  errorBox: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 12, padding: 14, alignItems: 'center' },
  errorText: { color: '#dc2626', fontSize: 13, fontWeight: '500', textAlign: 'center' },
  retryBtn: { backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 28, marginTop: 12 },
  retryBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  brief: { backgroundColor: '#6366f1', borderRadius: 16, padding: 16, marginBottom: 16 },
  briefTitle: { color: '#c7d2fe', fontSize: 11, fontWeight: '700', marginBottom: 6 },
  briefText: { color: '#fff', fontSize: 14, lineHeight: 20 },
  result: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 16, alignItems: 'center', shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  resultLabel: { fontSize: 12, color: '#64748b', marginBottom: 4 },
  resultScore: { fontSize: 32, fontWeight: '800', color: '#6366f1' },
  resultXp: { fontSize: 13, color: '#10b981', marginTop: 4 },
  qCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  qCategory: { fontSize: 11, color: '#94a3b8', fontWeight: '700', marginBottom: 8 },
  qText: { fontSize: 15, fontWeight: '600', color: '#1e293b', marginBottom: 12 },
  qRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  qTextFlex: { flex: 1 },
  option: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 10, padding: 12, marginBottom: 8 },
  optionSelected: { borderColor: '#6366f1', backgroundColor: '#eef2ff' },
  optionCorrect: { borderColor: '#10b981', backgroundColor: '#d1fae5' },
  optionWrong: { borderColor: '#ef4444', backgroundColor: '#fee2e2' },
  optionText: { fontSize: 14, color: '#1e293b' },
  explanation: { fontSize: 12, color: '#64748b', marginTop: 8, lineHeight: 18 },

  // Fixed bottom bar (2 rows: Previous/Next, then Finish exam / Back to Home)
  footer: {
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
    backgroundColor: '#f8fafc',
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  navRow: { flexDirection: 'row', gap: 12 },
  navBtn: { flex: 1, borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  prevBtn: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#c7d2fe' },
  prevBtnText: { color: '#6366f1', fontWeight: '700', fontSize: 15 },
  nextBtn: { backgroundColor: '#6366f1' },
  nextBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  nextBtnDisabled: { backgroundColor: '#c7d2fe' },
  navBtnDisabled: { opacity: 0.5 },
  navBtnTextDisabled: { color: '#94a3b8' },
  finishBtn: { backgroundColor: '#10b981', borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  finishBtnDisabled: { backgroundColor: '#a7f3d0' },
  finishBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },

  // NEW: badge popup styles
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  modalCard: { backgroundColor: '#fff', borderRadius: 20, padding: 24, alignItems: 'center', width: '100%', maxWidth: 340 },
  modalEmoji: { fontSize: 44 },
  modalBadgeRow: { alignItems: 'center', marginTop: 14 },
  modalDesc: { fontSize: 12, color: '#64748b', marginTop: 2, textAlign: 'center' },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#1e293b', marginTop: 8 },
  modalBadge: { fontSize: 16, fontWeight: '700', color: '#6366f1', marginTop: 8 },
  modalXp: { fontSize: 13, color: '#10b981', marginTop: 10 },
  modalBtn: { backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 32, marginTop: 20 },
  modalBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});