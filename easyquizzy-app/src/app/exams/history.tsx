import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, RefreshControl, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { examApi } from "../../lib/exam-api";
import { errorInfo, formatMarks, formatPercent, formatWhen } from "../../lib/exam-utils";

// The student's finished school exams, newest first. Tap one to see its result.

type Row = {
  id: string;
  assessment_id: string;
  name: string | null;
  status: string;
  marks: number | null;
  max_marks: number | null;
  accuracy: number | null;
  submitted_at: string | null;
};

const PAGE = 50;

export default function ExamHistoryScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [problem, setProblem] = useState<{ message: string; retry: boolean } | null>(null);
  const [more, setMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const data = await examApi.history(PAGE, 0);
      setRows(data.attempts ?? []);
      setTotal(data.total ?? 0);
      setState("ready");
    } catch (e) {
      const info = errorInfo(e);
      if (info.school) return;
      setProblem({ message: info.message, retry: info.retry });
      setState("error");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const loadMore = async () => {
    setMore(true);
    try {
      const data = await examApi.history(PAGE, rows.length);
      setRows((r) => [...r, ...(data.attempts ?? [])]);
      setTotal(data.total ?? total);
    } catch (e) {
      const info = errorInfo(e);
      setProblem({ message: info.message, retry: info.retry });
    } finally {
      setMore(false);
    }
  };

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6366f1" />}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>My exams</Text>
          <TouchableOpacity onPress={() => router.push("/exams/report" as any)}>
            <Text style={styles.link}>My progress</Text>
          </TouchableOpacity>
        </View>

        {state === "loading" ? <ActivityIndicator color="#6366f1" style={{ marginTop: 30 }} /> : null}

        {problem ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{problem.message}</Text>
            {problem.retry ? (
              <TouchableOpacity onPress={() => { setState("loading"); void load(); }}>
                <Text style={styles.link}>Try again</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {state === "ready" && rows.length === 0 ? <Text style={styles.empty}>You have not taken any exam yet.</Text> : null}

        {rows.map((r) => (
          <TouchableOpacity key={r.id} style={styles.card} onPress={() => router.push(`/exams/result/${r.id}` as any)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{r.name ?? "Exam"}</Text>
              <Text style={styles.meta}>
                {r.status === "expired" ? "Time up" : "Submitted"}{r.submitted_at ? `  ·  ${formatWhen(r.submitted_at)}` : ""}
              </Text>
            </View>
            <View style={styles.right}>
              <Text style={styles.marks}>{formatMarks(r.marks)} / {formatMarks(r.max_marks)}</Text>
              <Text style={styles.meta}>{formatPercent(r.accuracy)}</Text>
            </View>
          </TouchableOpacity>
        ))}

        {rows.length < total ? (
          <TouchableOpacity style={styles.moreBtn} disabled={more} onPress={loadMore}>
            <Text style={styles.link}>{more ? "Loading..." : "Load more"}</Text>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.link}>Back</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  content: { padding: 20, paddingBottom: 40 },
  titleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
  title: { fontSize: 24, fontWeight: "800", color: "#1e293b" },
  empty: { textAlign: "center", color: "#94a3b8", marginTop: 30 },
  errBox: { backgroundColor: "#fef2f2", borderWidth: 1, borderColor: "#fecaca", borderRadius: 10, padding: 12, marginBottom: 12 },
  errText: { color: "#dc2626", fontSize: 13 },
  card: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 10, gap: 12 },
  name: { fontSize: 15, fontWeight: "700", color: "#1e293b" },
  meta: { fontSize: 11, color: "#94a3b8", marginTop: 2 },
  right: { alignItems: "flex-end" },
  marks: { fontSize: 16, fontWeight: "800", color: "#6366f1" },
  moreBtn: { alignItems: "center", paddingVertical: 12 },
  backBtn: { alignItems: "center", marginTop: 10 },
  link: { color: "#6366f1", fontSize: 14, fontWeight: "600" },
});
