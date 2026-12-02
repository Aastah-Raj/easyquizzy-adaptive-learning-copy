import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, Clock } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Alert, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SpeakerButton } from '../../components/speaker-button';
import { quizApi } from '../../lib/api';

interface Question {
  id: string;
  topic: string;
  difficulty: number;
  question: string;
  options: string[];
}

interface ExamPayload {
  attempt: { id: string; duration_seconds: number; num_questions: number; started_at: string };
  questions: Question[];
}

export default function ExamRunner() {
  const router = useRouter();
  const { id, data: dataParam } = useLocalSearchParams<{ id: string; data: string }>();
  const [data, setData] = useState<ExamPayload | null>(null);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const timing = useRef<Record<string, number>>({});
  const questionStart = useRef(Date.now());

  useEffect(() => {
    console.log('MOUNT: ExamRunner mounted for id =', id);
    return () => {
      console.log('UNMOUNT: ExamRunner unmounted for id =', id);
    };
  }, []);

  useEffect(() => {
    if (dataParam) {
      try {
        const decoded = decodeURIComponent(dataParam);
        const parsed = JSON.parse(decoded);
        console.log('DATA PARSED. attempt =', parsed.attempt);
        setData(parsed);
      } catch {
        try {
          const parsed = JSON.parse(dataParam);
          console.log('DATA PARSED (fallback). attempt =', parsed.attempt);
          setData(parsed);
        } catch (e) {
          console.error('Failed to parse exam data', e);
        }
      }
    }
  }, [dataParam]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // FIX: started_at from backend may lack a timezone marker (Z / +offset).
  // Without one, JS parses it as LOCAL time instead of UTC, causing a
  // several-hour skew that makes "remaining" hit 0 immediately.
  // This forces UTC parsing when no timezone marker is present.
  const startedAtRaw = data?.attempt.started_at;
  const startedAt = startedAtRaw
    ? new Date(
        /[Z+-]\d{2}:?\d{2}$|Z$/.test(startedAtRaw) ? startedAtRaw : startedAtRaw + 'Z'
      ).getTime()
    : 0;

  const isValidStart = !isNaN(startedAt) && startedAt > 0;
  const remaining = data
    ? (isValidStart
        ? Math.max(0, data.attempt.duration_seconds * 1000 - (now - startedAt))
        : data.attempt.duration_seconds * 1000)
    : 0;
  const mins = Math.floor(remaining / 60000);
  const secs = Math.floor((remaining % 60000) / 1000);

  async function submit() {
    console.log('SUBMIT CALLED. id =', id, 'remaining =', remaining, 'idx =', idx, 'answers =', answers, 'submitting =', submitting);
    if (!data || submitting) return;
    setSubmitting(true);
    const cur = data.questions[idx];
    if (cur) {
      timing.current[cur.id] = (timing.current[cur.id] ?? 0) + (Date.now() - questionStart.current);
    }
    const answersList = data.questions.map(q => ({
      question_id: q.id,
      selected_index: answers[q.id] ?? null,
      time_ms: timing.current[q.id] ?? 0,
    }));
    try {
      const result = await quizApi.submit(data.attempt.id, answersList);
      router.replace(`/exam/results/${data.attempt.id}?data=${encodeURIComponent(JSON.stringify(result))}` as any);
    } catch (err: any) {
      Alert.alert('Error', err.message);
      setSubmitting(false);
    }
  }

  useEffect(() => {
    if (data && isValidStart && remaining === 0 && !submitting) {
      console.log('AUTO-SUBMIT TRIGGERED for id =', id, 'because remaining hit 0');
      submit();
    }
  }, [remaining, data]);

  if (!data) return <View style={styles.center}><Text>Loading...</Text></View>;

  const q = data.questions[idx];
  const total = data.questions.length;
  const isLast = idx === total - 1;
  const answered = Object.values(answers).filter(v => v !== null && v !== undefined).length;

  function goTo(nextIdx: number) {
    timing.current[q.id] = (timing.current[q.id] ?? 0) + (Date.now() - questionStart.current);
    questionStart.current = Date.now();
    setIdx(nextIdx);
  }

  function selectOption(i: number) {
    setAnswers(prev => ({ ...prev, [q.id]: i }));
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        {/* <TouchableOpacity onPress={() => router.back()}> */}
        <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/practice' as any)}>
          <ChevronLeft size={24} color="#475569" />
        </TouchableOpacity>
        <View style={styles.timer}>
          <Clock size={16} color="#6366f1" />
          <Text style={styles.timerText}>{String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}</Text>
        </View>
        <Text style={styles.progress}>{idx + 1}/{total}</Text>
      </View>

      {/* Progress bar */}
      <View style={styles.progressBg}>
        <View style={[styles.progressFill, { width: `${((idx + 1) / total) * 100}%` }]} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* Topic */}
        <View style={styles.topicRow}>
          <Text style={styles.topic}>{q.topic}</Text>
          <Text style={styles.difficulty}>Difficulty {q.difficulty}/5</Text>
        </View>

        {/* Question */}
        <View style={styles.questionRow}>
          <Text style={[styles.question, styles.questionFlex]}>{q.question}</Text>
          <SpeakerButton text={q.question} />
        </View>

        {/* Options */}
        <View style={styles.options}>
          {q.options.map((opt, i) => {
            const selected = answers[q.id] === i;
            return (
              <TouchableOpacity
                key={i}
                onPress={() => selectOption(i)}
                style={[styles.option, selected && styles.optionSelected]}
              >
                <View style={[styles.optionLetter, selected && styles.optionLetterSelected]}>
                  <Text style={[styles.optionLetterText, selected && styles.optionLetterTextSelected]}>
                    {String.fromCharCode(65 + i)}
                  </Text>
                </View>
                <Text style={styles.optionText}>{opt}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>

      {/* Footer */}
      <View style={styles.footer}>
        <Text style={styles.answered}>Answered {answered}/{total}</Text>
        <View style={styles.footerBtns}>
          <TouchableOpacity style={[styles.prevBtn, idx === 0 && styles.btnDisabled]} disabled={idx === 0} onPress={() => goTo(idx - 1)}>
            <Text style={styles.prevBtnText}>Previous</Text>
          </TouchableOpacity>
          {isLast ? (
            <TouchableOpacity style={[styles.submitBtn, submitting && styles.btnDisabled]} disabled={submitting} onPress={submit}>
              <Text style={styles.submitBtnText}>{submitting ? 'Submitting...' : 'Submit'}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.nextBtn} onPress={() => goTo(idx + 1)}>
              <Text style={styles.nextBtnText}>Next</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16 },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#f1f5f9', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 },
  timerText: { fontSize: 14, fontWeight: '700', color: '#6366f1' },
  progress: { fontSize: 14, fontWeight: '600', color: '#64748b' },
  progressBg: { height: 4, backgroundColor: '#e2e8f0', marginHorizontal: 16 },
  progressFill: { height: 4, backgroundColor: '#6366f1', borderRadius: 2 },
  content: { padding: 20, paddingBottom: 120 },
  topicRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  topic: { backgroundColor: '#f1f5f9', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, fontSize: 12, fontWeight: '600', color: '#475569' },
  difficulty: { fontSize: 12, color: '#94a3b8', paddingVertical: 4 },
  question: { fontSize: 18, fontWeight: '700', color: '#1e293b', lineHeight: 26, marginBottom: 24 },
  questionRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  questionFlex: { flex: 1 },
  options: { gap: 10 },
  option: { flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: '#e2e8f0', borderRadius: 14, padding: 14, gap: 12 },
  optionSelected: { borderColor: '#6366f1', backgroundColor: '#eef2ff' },
  optionLetter: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: '#e2e8f0', justifyContent: 'center', alignItems: 'center' },
  optionLetterSelected: { borderColor: '#6366f1', backgroundColor: '#6366f1' },
  optionLetterText: { fontSize: 13, fontWeight: '700', color: '#64748b' },
  optionLetterTextSelected: { color: '#fff' },
  optionText: { flex: 1, fontSize: 14, color: '#1e293b' },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#e2e8f0', padding: 16 },
  answered: { fontSize: 12, color: '#94a3b8', marginBottom: 10, textAlign: 'center' },
  footerBtns: { flexDirection: 'row', gap: 10 },
  prevBtn: { flex: 1, borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  prevBtnText: { fontSize: 15, fontWeight: '600', color: '#475569' },
  nextBtn: { flex: 2, backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  nextBtnText: { fontSize: 15, fontWeight: '700', color: '#fff' },
  submitBtn: { flex: 2, backgroundColor: '#10b981', borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  submitBtnText: { fontSize: 15, fontWeight: '700', color: '#fff' },
  btnDisabled: { opacity: 0.5 },
});