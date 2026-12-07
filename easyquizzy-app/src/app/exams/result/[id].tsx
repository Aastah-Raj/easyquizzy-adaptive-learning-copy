import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, RefreshControl, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { examApi } from "../../../lib/exam-api";
import {
  ExamOutcome, Gamification, errorInfo, examStore, formatMarks, formatPercent, formatWhen, reviewNote,
} from "../../../lib/exam-utils";
import { POINTS_NAME } from "../../../lib/labels";

// The result of a school exam. The id in the address is the ATTEMPT's id.
// Right after a submit the answer of the submit is used (it carries the XP and badges); otherwise GET attempt.
// The correct answers are NEVER shown here: only the "Review answers" button, and only when review.available is true.

export default function ExamResultScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const attemptId = String(id ?? "");
  const [data, setData] = useState<ExamOutcome | null>(null);
  const [gami, setGami] = useState<Gamification>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [problem, setProblem] = useState<{ message: string; retry: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchIt = useCallback(async (): Promise<boolean> => {
    try {
      const res = await examApi.getAttempt(attemptId);
      if (res?.status === "in_progress") {
        router.replace(`/exams/${res.attempt.assessment_id}` as any); // still running: back into the exam
        return true;
      }
      setData(res);
      return true;
    } catch (e) {
      const info = errorInfo(e);
      if (info.school) return true;
      setProblem({ message: info.message, retry: info.retry });
      return false;
    }
  }, [attemptId]);

  const load = useCallback(async () => {
    setState("loading");
    setProblem(null);
    const stored = examStore.get(attemptId);
    if (stored) {
      setData(stored);
      setGami(stored.gamification ?? null);
      setState("ready");
      return;
    }
    setState((await fetchIt()) ? "ready" : "error");
  }, [attemptId, fetchIt]);

  useEffect(() => { void load(); }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchIt(); // the review may have opened meanwhile
    setRefreshing(false);
  };

  if (state === "loading" || (state === "ready" && !data)) {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#6366f1" />
      </SafeAreaView>
    );
  }

  if (state === "error" || !data) {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <Text style={styles.errText}>{problem?.message ?? "Something went wrong"}</Text>
        {problem?.retry ? (
          <TouchableOpacity style={styles.btn} onPress={() => { void load(); }}>
            <Text style={styles.btnText}>Try again</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={styles.linkBtn} onPress={() => router.replace("/(tabs)" as any)}>
          <Text style={styles.linkText}>Back to Home</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const r = data.result;
  const note = reviewNote(data.review);
  const reviewOpen = !!data.review?.available;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6366f1" />}>
        <Text style={styles.title}>{data.attempt?.name ?? "Exam result"}</Text>
        <Text style={styles.status}>
          {r.timed_out ? "Time was up: your answers were submitted automatically." : "Submitted"}
          {r.submitted_at ? `  ·  ${formatWhen(r.submitted_at)}` : ""}
        </Text>

        <View style={styles.marksCard}>
          <Text style={styles.marksLabel}>Your marks</Text>
          <Text style={styles.marks}>{formatMarks(r.marks)} / {formatMarks(r.max_marks)}</Text>
          <Text style={styles.acc}>Accuracy {formatPercent(r.accuracy)}</Text>
        </View>

        <View style={styles.statsRow}>
          <Stat label="Correct" value={r.correct} color="#16a34a" />
          <Stat label="Wrong" value={r.wrong} color="#dc2626" />
          <Stat label="Skipped" value={r.unattempted} color="#64748b" />
        </View>
        {r.avg_time_ms ? <Text style={styles.small}>About {Math.round(r.avg_time_ms / 1000)} s per question</Text> : null}

        {gami && gami.xp_earned > 0 ? <Text style={styles.xp}>+{gami.xp_earned} {POINTS_NAME} earned</Text> : null}
        {(gami?.new_badges ?? []).map((b, i) => (
          <Text key={b.code ?? i} style={styles.badge}>{b.icon ?? "🏅"} New badge: {b.name}</Text>
        ))}
        <Text style={styles.xpNote}>{POINTS_NAME} are given only for your first attempt of an exam.</Text>

        {reviewOpen ? (
          <TouchableOpacity style={styles.btn} onPress={() => router.push(`/exams/review/${attemptId}` as any)}>
            <Text style={styles.btnText}>Review answers</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.noteBox}>
            <Text style={styles.noteText}>{note ?? "Answers are not available yet."}</Text>
          </View>
        )}

        <TouchableOpacity style={styles.linkBtn} onPress={() => router.push("/exams/history" as any)}>
          <Text style={styles.linkText}>My exam history</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.linkBtn} onPress={() => router.replace("/(tabs)" as any)}>
          <Text style={styles.linkText}>Back to Home</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function Stat({ label, value, color }: { label: string; value: number | null; color: string }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color }]}>{value ?? "-"}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  center: { alignItems: "center", justifyContent: "center", padding: 24 },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: "800", color: "#1e293b" },
  status: { fontSize: 12, color: "#64748b", marginTop: 4, marginBottom: 16 },
  marksCard: { backgroundColor: "#6366f1", borderRadius: 20, padding: 20, alignItems: "center", marginBottom: 14 },
  marksLabel: { color: "#c7d2fe", fontSize: 12, fontWeight: "700" },
  marks: { color: "#fff", fontSize: 38, fontWeight: "800", marginVertical: 4 },
  acc: { color: "#e0e7ff", fontSize: 13 },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 8 },
  stat: { flex: 1, backgroundColor: "#fff", borderRadius: 14, padding: 14, alignItems: "center" },
  statValue: { fontSize: 22, fontWeight: "800" },
  statLabel: { fontSize: 11, color: "#64748b", marginTop: 2 },
  small: { fontSize: 12, color: "#64748b", textAlign: "center", marginBottom: 8 },
  xp: { fontSize: 15, fontWeight: "800", color: "#16a34a", textAlign: "center", marginTop: 8 },
  badge: { fontSize: 13, color: "#6366f1", fontWeight: "700", textAlign: "center", marginTop: 4 },
  xpNote: { fontSize: 12, color: "#94a3b8", textAlign: "center", marginTop: 6, marginBottom: 18 },
  noteBox: { backgroundColor: "#fffbeb", borderWidth: 1, borderColor: "#fde68a", borderRadius: 12, padding: 14, marginBottom: 6 },
  noteText: { color: "#92400e", fontSize: 13, textAlign: "center" },
  errText: { fontSize: 14, color: "#dc2626", textAlign: "center", marginBottom: 12 },
  btn: { backgroundColor: "#6366f1", borderRadius: 12, paddingVertical: 14, alignItems: "center", marginBottom: 6 },
  btnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  linkBtn: { marginTop: 14, alignItems: "center" },
  linkText: { color: "#6366f1", fontSize: 14, fontWeight: "600" },
});