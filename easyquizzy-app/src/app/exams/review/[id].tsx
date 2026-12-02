import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SpeakerButton } from "../../../components/speaker-button";
import { examApi } from "../../../lib/exam-api";
import { errorInfo, formatMarks } from "../../../lib/exam-utils";

// The review of a finished school exam, question by question, WITH the correct answers.
// The server only opens it when the exam window is over (and the organiser allows it). Until then it answers 403
// with a readable text, which is shown as it is. The id in the address is the ATTEMPT's id.

type Item = {
  question_id: string;
  position: number | null;
  question: string;
  options: string[];
  correct_index: number;
  selected_index: number | null;
  is_correct: boolean;
  time_ms: number | null;
  marked_for_review: boolean;
  explanation: string | null;
  topic?: string | null;
};

export default function ExamReviewScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const attemptId = String(id ?? "");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [problem, setProblem] = useState<{ message: string; retry: boolean } | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [summary, setSummary] = useState<{ name: string | null; marks: number | null; max: number | null } | null>(null);
  const [filter, setFilter] = useState<"all" | "wrong" | "skipped">("all");

  const load = useCallback(async () => {
    setState("loading");
    setProblem(null);
    try {
      const data = await examApi.review(attemptId);
      setItems(data.review ?? []);
      setSummary({ name: data.attempt?.name ?? null, marks: data.result?.marks ?? null, max: data.result?.max_marks ?? null });
      setState("ready");
    } catch (e) {
      const info = errorInfo(e);
      if (info.school) return;
      setProblem({ message: info.message, retry: info.retry }); // for a closed review this is the server's own 403 text
      setState("error");
    }
  }, [attemptId]);

  useEffect(() => { void load(); }, [load]);

  if (state === "loading") {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#6366f1" />
      </SafeAreaView>
    );
  }

  if (state === "error") {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <Text style={styles.errTitle}>Answers are not available</Text>
        <Text style={styles.errText}>{problem?.message}</Text>
        {problem?.retry ? (
          <TouchableOpacity style={styles.btn} onPress={() => { void load(); }}>
            <Text style={styles.btnText}>Try again</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={styles.linkBtn} onPress={() => router.back()}>
          <Text style={styles.linkText}>Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const shown = items.filter((x) =>
    filter === "wrong" ? x.selected_index != null && !x.is_correct : filter === "skipped" ? x.selected_index == null : true
  );

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{summary?.name ?? "Review"}</Text>
        <Text style={styles.sub}>Marks {formatMarks(summary?.marks)} / {formatMarks(summary?.max)}</Text>

        <View style={styles.chips}>
          {(["all", "wrong", "skipped"] as const).map((f) => (
            <TouchableOpacity key={f} style={[styles.chip, filter === f && styles.chipOn]} onPress={() => setFilter(f)}>
              <Text style={[styles.chipText, filter === f && styles.chipTextOn]}>{f === "all" ? "All" : f === "wrong" ? "Wrong" : "Skipped"}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {shown.length === 0 ? <Text style={styles.empty}>Nothing here.</Text> : null}

        {shown.map((x) => (
          <View key={x.question_id} style={styles.card}>
            <Text style={styles.qMeta}>
              Q{x.position ?? ""}{x.topic ? ` · ${x.topic}` : ""}{x.marked_for_review ? " · marked for review" : ""}
            </Text>
            <View style={styles.qRow}>
              <Text style={[styles.qText, styles.qTextFlex]}>{x.question}</Text>
              <SpeakerButton text={x.question} />
            </View>
            {x.options.map((opt, i) => {
              const isCorrect = i === x.correct_index;
              const isMine = x.selected_index === i;
              return (
                <View key={i} style={[styles.option, isCorrect && styles.optionCorrect, isMine && !isCorrect && styles.optionWrong]}>
                  <Text style={styles.optionText}>
                    {opt}{isCorrect ? "  ✓ correct" : ""}{isMine && !isCorrect ? "  ✗ your answer" : ""}{isMine && isCorrect ? "  (your answer)" : ""}
                  </Text>
                </View>
              );
            })}
            {x.selected_index == null ? <Text style={styles.skipped}>You skipped this question.</Text> : null}
            {x.explanation ? (
              <View style={styles.qRow}>
                <Text style={[styles.explanation, styles.qTextFlex]}>💡 {x.explanation}</Text>
                <SpeakerButton text={x.explanation} />
              </View>
            ) : null}
            {x.time_ms ? <Text style={styles.time}>Time: {Math.round(x.time_ms / 1000)} s</Text> : null}
          </View>
        ))}

        <TouchableOpacity style={styles.linkBtn} onPress={() => router.back()}>
          <Text style={styles.linkText}>Back</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  center: { alignItems: "center", justifyContent: "center", padding: 24 },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: "800", color: "#1e293b" },
  sub: { fontSize: 13, color: "#64748b", marginTop: 4, marginBottom: 14 },
  chips: { flexDirection: "row", gap: 8, marginBottom: 14 },
  chip: { borderWidth: 1.5, borderColor: "#e2e8f0", borderRadius: 20, paddingHorizontal: 14, paddingVertical: 7, backgroundColor: "#fff" },
  chipOn: { backgroundColor: "#6366f1", borderColor: "#6366f1" },
  chipText: { fontSize: 13, fontWeight: "600", color: "#475569" },
  chipTextOn: { color: "#fff" },
  empty: { textAlign: "center", color: "#94a3b8", marginVertical: 20 },
  card: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12 },
  qMeta: { fontSize: 11, fontWeight: "700", color: "#94a3b8", marginBottom: 6 },
  qText: { fontSize: 15, fontWeight: "600", color: "#1e293b", marginBottom: 10 },
  qRow: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginBottom: 8 },
  qTextFlex: { flex: 1, marginBottom: 0 },
  option: { borderWidth: 1.5, borderColor: "#e2e8f0", borderRadius: 10, padding: 10, marginBottom: 6 },
  optionCorrect: { borderColor: "#10b981", backgroundColor: "#d1fae5" },
  optionWrong: { borderColor: "#ef4444", backgroundColor: "#fee2e2" },
  optionText: { fontSize: 14, color: "#1e293b" },
  skipped: { fontSize: 12, color: "#64748b", marginTop: 4 },
  explanation: { fontSize: 12, color: "#475569", marginTop: 8, lineHeight: 18 },
  time: { fontSize: 11, color: "#94a3b8", marginTop: 6 },
  errTitle: { fontSize: 18, fontWeight: "700", color: "#1e293b", marginBottom: 8 },
  errText: { fontSize: 14, color: "#92400e", textAlign: "center", marginBottom: 12 },
  btn: { backgroundColor: "#6366f1", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 28, marginTop: 8 },
  btnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  linkBtn: { marginTop: 14, alignItems: "center" },
  linkText: { color: "#6366f1", fontSize: 14, fontWeight: "600" },
});
