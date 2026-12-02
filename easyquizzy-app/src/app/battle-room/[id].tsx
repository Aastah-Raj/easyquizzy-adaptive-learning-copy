import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
    ActivityIndicator, Alert, AppState, BackHandler,
    SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from "react-native";
import { SpeakerButton } from "../../components/speaker-button";
import { ApiError } from "../../lib/api";
import { ExamAnswerIn, examApi } from "../../lib/exam-api";
import {
    AnswerState, ExamAttempt, ExamQuestion, errorInfo, examStore, formatClock, markingText,
} from "../../lib/exam-utils";

// Taking a school exam. The route id is the EXAM's id: POST /quiz/exam/start starts it, or RESUMES the running attempt.
//  * The clock is the SERVER's: we only count down from `remaining_seconds` (and take the new value that every
//    save answers with). The phone's own date/time is never used to work out the deadline.
//  * Every change is saved to the server about 1 second later (PUT .../answers). If that fails the answer stays on
//    the phone and is sent again; everything still waiting is sent when the app goes to the background and before submit.
//  * At 0 the exam is submitted by itself.

const SAVE_DELAY_MS = 1000;
const RETRY_SAVE_MS = 5000;
const MAX_BATCH = 100; // the server takes at most 100 answers per call
// a clock that never jumps when the person changes the phone's date/time
const now = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());

type Problem = { message: string; retry: boolean };

export default function ExamScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const assessmentId = String(id ?? "");

  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState<ExamAttempt | null>(null);
  const [resumed, setResumed] = useState(false);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, AnswerState>>({});
  const [index, setIndex] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "failed">("idle");
  const [submitting, setSubmitting] = useState(false);
  const [timeUp, setTimeUp] = useState(false);
  const [submitError, setSubmitError] = useState<Problem | null>(null);

  // latest values for timers and callbacks
  const clock = useRef({ base: 0, at: 0 });                 // the server's remaining seconds, and when we got them
  const attemptRef = useRef<ExamAttempt | null>(null);
  const answersRef = useRef<Record<string, AnswerState>>({});
  const questionsRef = useRef<ExamQuestion[]>([]);
  const indexRef = useRef(0);
  const dirty = useRef<Map<string, number>>(new Map());      // question id -> version, still to be saved
  const versionCounter = useRef(0);
  const spent = useRef<Record<string, number>>({});          // ms spent on each question
  const visitStart = useRef(now());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve()); // saves run one after the other
  const submittingRef = useRef(false);
  const doneRef = useRef(false);
  const autoSubmitted = useRef(false);
  const mounted = useRef(true);
  const submitRef = useRef<(auto: boolean) => Promise<void>>(async () => {});

  const timeFor = (qid: string) => {
    const cur = questionsRef.current[indexRef.current];
    return (spent.current[qid] ?? 0) + (cur && cur.id === qid ? now() - visitStart.current : 0);
  };

  const buildItem = (qid: string): ExamAnswerIn => {
    const a = answersRef.current[qid] ?? { selected_index: null, marked_for_review: false };
    const t = Math.round(timeFor(qid));
    return { question_id: qid, selected_index: a.selected_index, marked_for_review: a.marked_for_review, ...(t > 0 ? { time_ms: t } : {}) };
  };

  const setSaving = (s: "idle" | "saving" | "failed") => { if (mounted.current) setSaveState(s); };

  // ─── saving ──────────────────────────────────────────────
  const scheduleSave = (ms: number) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { saveTimer.current = null; void flush(); }, ms);
  };

  const timeIsOver = () => {
    // the server says the time is over and the exam is already scored: show the result
    const att = attemptRef.current;
    if (!att || doneRef.current) return;
    doneRef.current = true;
    router.replace(`/exams/result/${att.id}` as any);
  };

  const doFlush = async (force: boolean): Promise<boolean> => {
    const att = attemptRef.current;
    if (!att || doneRef.current) return true;
    const ids = [...dirty.current.keys()].slice(0, MAX_BATCH);
    if (ids.length === 0 && !force) return true;
    const versions = ids.map((q) => dirty.current.get(q));
    setSaving("saving");
    try {
      const res = await examApi.saveAnswers(att.id, ids.map(buildItem));
      ids.forEach((q, i) => { if (dirty.current.get(q) === versions[i]) dirty.current.delete(q); }); // changed meanwhile: stays
      if (res && typeof res.remaining_seconds === "number") clock.current = { base: res.remaining_seconds, at: now() };
      setSaving(dirty.current.size ? "saving" : "idle");
      if (dirty.current.size > 0) scheduleSave(0); // more than 100 were waiting
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) { timeIsOver(); return true; }
      setSaving("failed");
      scheduleSave(RETRY_SAVE_MS); // keep the answers on the phone and send them again
      return false;
    }
  };

  const flush = (force = false): Promise<boolean> => {
    const p = chain.current.then(() => doFlush(force));
    chain.current = p.catch(() => undefined);
    return p;
  };

  const markDirty = (qid: string) => {
    dirty.current.set(qid, ++versionCounter.current);
    scheduleSave(SAVE_DELAY_MS);
  };

  // ─── start / resume ──────────────────────────────────────
  const begin = useCallback(async () => {
    setPhase("loading");
    setProblem(null);
    try {
      const data = await examApi.start(assessmentId);
      if (!mounted.current) return;
      const att: ExamAttempt = data.attempt;
      const qs: ExamQuestion[] = data.questions ?? [];
      const saved: Record<string, AnswerState> = {};
      for (const [qid, a] of Object.entries(data.answers ?? {}) as [string, any][]) {
        saved[qid] = { selected_index: a?.selected_index ?? null, marked_for_review: !!a?.marked_for_review };
      }
      attemptRef.current = att;
      questionsRef.current = qs;
      answersRef.current = saved;
      indexRef.current = 0;
      clock.current = { base: att.remaining_seconds, at: now() };
      visitStart.current = now();
      setAttempt(att);
      setQuestions(qs);
      setAnswers(saved);
      setIndex(0);
      setRemaining(att.remaining_seconds);
      setResumed(!!data.resumed);
      setPhase("ready");
    } catch (e) {
      const info = errorInfo(e);
      if (info.school) return; // "choose your school first": the school screen opens by itself
      if (mounted.current) { setProblem({ message: info.message, retry: info.retry }); setPhase("error"); }
    }
  }, [assessmentId]);

  useEffect(() => { void begin(); }, [begin]);

  // ─── the countdown ───────────────────────────────────────
  useEffect(() => {
    if (phase !== "ready") return;
    const t = setInterval(() => {
      const left = Math.max(0, clock.current.base - (now() - clock.current.at) / 1000);
      setRemaining(left);
      if (left <= 0 && !autoSubmitted.current && !doneRef.current) {
        autoSubmitted.current = true;
        setTimeUp(true);
        void submitRef.current(true);
      }
    }, 500);
    return () => clearInterval(t);
  }, [phase]);

  // ─── submit ──────────────────────────────────────────────
  const submit = async (auto: boolean) => {
    const att = attemptRef.current;
    if (!att || submittingRef.current || doneRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    try {
      // save everything that waits, 100 at a time, until nothing is left or a save fails
      let saved = true;
      while (saved && dirty.current.size > 0 && !doneRef.current) saved = await flush();
      if (doneRef.current) return; // the server already said the time is over and showed the result
      // what could not be saved (at most 100) travels WITH the submit as its last sync. More than that can not be sent
      // in one call, so then nothing is submitted (and nothing is lost): the person tries again when the connection is back
      if (dirty.current.size > MAX_BATCH) {
        throw new ApiError("Your answers could not be saved yet. Check your connection and try again.", "network");
      }
      const leftovers = [...dirty.current.keys()].map(buildItem);
      const res = await examApi.submit(att.id, leftovers);
      doneRef.current = true;
      examStore.set(att.id, res);
      router.replace(`/exams/result/${att.id}` as any);
    } catch (e) {
      const info = errorInfo(e);
      if (mounted.current) setSubmitError({ message: info.message, retry: info.retry || auto });
      submittingRef.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };
  submitRef.current = submit;

  const confirmSubmit = () => {
    const answered = questions.filter((q) => answers[q.id]?.selected_index != null).length;
    const marked = questions.filter((q) => answers[q.id]?.marked_for_review).length;
    Alert.alert(
      "Submit exam?",
      `Answered ${answered} of ${questions.length}.${marked ? ` ${marked} marked for review.` : ""}\n\nYou can not change your answers after submitting.`,
      [
        { text: "Keep working", style: "cancel" },
        { text: "Submit", style: "destructive", onPress: () => { void submit(false); } },
      ]
    );
  };

  // ─── answers ─────────────────────────────────────────────
  const update = (qid: string, patch: Partial<AnswerState>) => {
    const cur = answersRef.current[qid] ?? { selected_index: null, marked_for_review: false };
    const next = { ...answersRef.current, [qid]: { ...cur, ...patch } };
    answersRef.current = next;
    setAnswers(next);
    markDirty(qid);
  };

  const go = (i: number) => {
    const q = questionsRef.current[indexRef.current];
    if (q) spent.current[q.id] = (spent.current[q.id] ?? 0) + (now() - visitStart.current);
    visitStart.current = now();
    indexRef.current = i;
    setIndex(i);
  };

  // ─── background, back button, leaving ───────────────────
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (!attemptRef.current || doneRef.current) return;
      void flush(s === "active"); // going away: save what waits. Coming back: also ask the server for the clock
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!attemptRef.current || doneRef.current) return false;
      Alert.alert("Leave the exam?", "The timer keeps running. You can come back and resume from Home until the time is over.", [
        { text: "Stay", style: "cancel" },
        { text: "Leave", onPress: () => { void flush(); router.replace("/(tabs)" as any); } },
      ]);
      return true;
    });
    return () => sub.remove();
  }, []);

  useEffect(() => () => {
    mounted.current = false;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (attemptRef.current && !doneRef.current && dirty.current.size > 0) void doFlush(false); // do not lose the last change
  }, []);

  // ─── screens ─────────────────────────────────────────────
  if (phase === "loading") {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#6366f1" />
        <Text style={styles.muted}>Loading your exam... The first load can take 1-2 minutes.</Text>
      </SafeAreaView>
    );
  }

  if (phase === "error" || !attempt) {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <Text style={styles.errTitle}>Can't open this exam</Text>
        <Text style={styles.errText}>{problem?.message ?? "Something went wrong"}</Text>
        {problem?.retry ? (
          <TouchableOpacity style={styles.btn} onPress={() => { void begin(); }}>
            <Text style={styles.btnText}>Try again</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={styles.linkBtn} onPress={() => router.replace("/(tabs)" as any)}>
          <Text style={styles.linkText}>Back to Home</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const q = questions[index];
  const a = q ? answers[q.id] : undefined;
  const answeredCount = questions.filter((x) => answers[x.id]?.selected_index != null).length;
  const locked = submitting || timeUp;
  const canGoBack = attempt.allow_review !== false;
  const low = remaining <= 60;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.examName} numberOfLines={1}>{attempt.name ?? "Exam"}</Text>
          <Text style={styles.sub}>
            {answeredCount}/{questions.length} answered · {markingText(attempt.marking, attempt.marking.incorrect < 0)}
          </Text>
        </View>
        <View style={[styles.timer, low && styles.timerLow]}>
          <Text style={[styles.timerText, low && styles.timerTextLow]}>{formatClock(remaining)}</Text>
        </View>
      </View>

      {resumed ? <Text style={styles.banner}>Resumed: your saved answers are back.</Text> : null}
      {saveState === "failed" ? <Text style={styles.warn}>Not saved yet. We will try again. Keep the app open.</Text> : null}

      <ScrollView contentContainerStyle={styles.content}>
        {q ? (
          <View style={styles.card}>
            <Text style={styles.qMeta}>Question {index + 1} of {questions.length}{q.topic ? ` · ${q.topic}` : ""}</Text>
            <View style={styles.qRow}>
              <Text style={[styles.qText, styles.qTextFlex]}>{q.question}</Text>
              <SpeakerButton text={q.question} />
            </View>
            {q.options.map((opt, i) => {
              const sel = a?.selected_index === i;
              return (
                <TouchableOpacity
                  key={i}
                  disabled={locked}
                  onPress={() => update(q.id, { selected_index: i })}
                  style={[styles.option, sel && styles.optionSel]}
                >
                  <Text style={[styles.optionText, sel && styles.optionTextSel]}>{opt}</Text>
                </TouchableOpacity>
              );
            })}
            <View style={styles.row}>
              <TouchableOpacity disabled={locked || a?.selected_index == null} onPress={() => update(q.id, { selected_index: null })}>
                <Text style={[styles.linkText, (locked || a?.selected_index == null) && styles.disabledText]}>Clear answer</Text>
              </TouchableOpacity>
              <TouchableOpacity disabled={locked} onPress={() => update(q.id, { marked_for_review: !a?.marked_for_review })}>
                <Text style={styles.linkText}>{a?.marked_for_review ? "Unmark review" : "Mark for review"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        <View style={styles.navRow}>
          {canGoBack && index > 0 ? (
            <TouchableOpacity style={styles.navBtn} disabled={locked} onPress={() => go(index - 1)}>
              <Text style={styles.navText}>Previous</Text>
            </TouchableOpacity>
          ) : <View style={{ flex: 1 }} />}
          {index < questions.length - 1 ? (
            <TouchableOpacity style={styles.navBtnPrimary} disabled={locked} onPress={() => go(index + 1)}>
              <Text style={styles.navTextPrimary}>Next</Text>
            </TouchableOpacity>
          ) : <View style={{ flex: 1 }} />}
        </View>

        {canGoBack ? (
          <View style={styles.palette}>
            {questions.map((x, i) => {
              const st = answers[x.id];
              return (
                <TouchableOpacity
                  key={x.id}
                  disabled={locked}
                  onPress={() => go(i)}
                  style={[styles.dot, st?.selected_index != null && styles.dotAnswered, st?.marked_for_review && styles.dotMarked, i === index && styles.dotCurrent]}
                >
                  <Text style={[styles.dotText, st?.selected_index != null && styles.dotTextOn]}>{i + 1}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
          <Text style={styles.muted}>You can not go back to earlier questions in this exam.</Text>
        )}

        <TouchableOpacity style={[styles.submitBtn, locked && styles.submitBtnOff]} disabled={locked} onPress={confirmSubmit}>
          <Text style={styles.submitText}>Submit exam</Text>
        </TouchableOpacity>
      </ScrollView>

      {timeUp || submitting || submitError ? (
        <View style={styles.overlay}>
          <View style={styles.overlayCard}>
            {timeUp ? <Text style={styles.overlayTitle}>Time is up!</Text> : null}
            {submitError ? (
              <>
                <Text style={styles.errText}>{submitError.message}</Text>
                {submitError.retry ? (
                  <TouchableOpacity style={styles.btn} onPress={() => { void submit(timeUp); }}>
                    <Text style={styles.btnText}>{timeUp ? "Submit now" : "Try again"}</Text>
                  </TouchableOpacity>
                ) : null}
                {!timeUp ? (
                  <TouchableOpacity style={styles.linkBtn} onPress={() => setSubmitError(null)}>
                    <Text style={styles.linkText}>Back to the exam</Text>
                  </TouchableOpacity>
                ) : null}
              </>
            ) : (
              <>
                <ActivityIndicator color="#6366f1" />
                <Text style={styles.muted}>{timeUp ? "Submitting your answers..." : "Submitting..."}</Text>
              </>
            )}
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  center: { alignItems: "center", justifyContent: "center", padding: 24 },
  muted: { fontSize: 13, color: "#64748b", textAlign: "center", marginTop: 12 },
  errTitle: { fontSize: 18, fontWeight: "700", color: "#1e293b", marginBottom: 8 },
  errText: { fontSize: 14, color: "#dc2626", textAlign: "center", marginBottom: 12 },
  btn: { backgroundColor: "#6366f1", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 28, marginTop: 8 },
  btnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  linkBtn: { marginTop: 14, alignItems: "center" },
  linkText: { color: "#6366f1", fontSize: 14, fontWeight: "600" },
  disabledText: { color: "#cbd5e1" },
  topBar: { flexDirection: "row", alignItems: "center", padding: 16, paddingBottom: 8, gap: 12 },
  examName: { fontSize: 17, fontWeight: "800", color: "#1e293b" },
  sub: { fontSize: 12, color: "#64748b", marginTop: 2 },
  timer: { backgroundColor: "#eef2ff", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  timerLow: { backgroundColor: "#fee2e2" },
  timerText: { fontSize: 18, fontWeight: "800", color: "#4338ca" },
  timerTextLow: { color: "#dc2626" },
  banner: { marginHorizontal: 16, marginBottom: 8, fontSize: 12, color: "#4338ca", backgroundColor: "#eef2ff", padding: 8, borderRadius: 8 },
  warn: { marginHorizontal: 16, marginBottom: 8, fontSize: 12, color: "#b45309", backgroundColor: "#fffbeb", padding: 8, borderRadius: 8 },
  content: { padding: 16, paddingBottom: 40 },
  card: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  qMeta: { fontSize: 11, fontWeight: "700", color: "#94a3b8", marginBottom: 8 },
  qText: { fontSize: 16, fontWeight: "600", color: "#1e293b", marginBottom: 14, lineHeight: 22 },
  qRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  qTextFlex: { flex: 1 },
  option: { borderWidth: 1.5, borderColor: "#e2e8f0", borderRadius: 10, padding: 12, marginBottom: 8 },
  optionSel: { borderColor: "#6366f1", backgroundColor: "#eef2ff" },
  optionText: { fontSize: 14, color: "#1e293b" },
  optionTextSel: { fontWeight: "700", color: "#4338ca" },
  row: { flexDirection: "row", justifyContent: "space-between", marginTop: 6 },
  navRow: { flexDirection: "row", gap: 10, marginBottom: 14 },
  navBtn: { flex: 1, borderWidth: 1.5, borderColor: "#e2e8f0", borderRadius: 12, paddingVertical: 12, alignItems: "center", backgroundColor: "#fff" },
  navText: { color: "#475569", fontWeight: "700" },
  navBtnPrimary: { flex: 1, backgroundColor: "#6366f1", borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  navTextPrimary: { color: "#fff", fontWeight: "700" },
  palette: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 18 },
  dot: { width: 36, height: 36, borderRadius: 18, borderWidth: 1.5, borderColor: "#e2e8f0", alignItems: "center", justifyContent: "center", backgroundColor: "#fff" },
  dotAnswered: { backgroundColor: "#6366f1", borderColor: "#6366f1" },
  dotMarked: { borderColor: "#f59e0b", borderWidth: 3 },
  dotCurrent: { borderColor: "#1e293b" },
  dotText: { fontSize: 12, fontWeight: "700", color: "#475569" },
  dotTextOn: { color: "#fff" },
  submitBtn: { backgroundColor: "#16a34a", borderRadius: 14, paddingVertical: 15, alignItems: "center" },
  submitBtnOff: { backgroundColor: "#bbf7d0" },
  submitText: { color: "#fff", fontSize: 15, fontWeight: "800" },
  overlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(15,23,42,0.55)", alignItems: "center", justifyContent: "center", padding: 24 },
  overlayCard: { backgroundColor: "#fff", borderRadius: 18, padding: 24, width: "100%", maxWidth: 340, alignItems: "center" },
  overlayTitle: { fontSize: 20, fontWeight: "800", color: "#1e293b", marginBottom: 10 },
});