import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, RefreshControl, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { examApi } from "../../lib/exam-api";
import { errorInfo, formatWhen } from "../../lib/exam-utils";

// The student's own trend across their last few exams, broken down by topic ("cluster").
// See GET /quiz/exam/report.

type Trend = "improving" | "declining" | "stable" | "insufficient_data";

type ReportExam = {
  id: string;
  name: string | null;
  accuracy: number | null;
  marks: number | null;
  max_marks: number | null;
  submitted_at: string | null;
};

type Cluster = { topic: string; accuracy_by_exam: (number | null)[]; trend: Trend };

type Report = { exams: ReportExam[]; clusters: Cluster[]; overall_trend: Trend };

const TREND_LABEL: Record<Trend, string> = {
  improving: "Improving",
  declining: "Needs attention",
  stable: "Steady",
  insufficient_data: "Not enough data yet",
};

const TREND_COLOR: Record<Trend, string> = {
  improving: "#16a34a",
  declining: "#dc2626",
  stable: "#6366f1",
  insufficient_data: "#6366f1",
};

function Sparkline({ series, color }: { series: (number | null)[]; color: string }) {
  return (
    <View style={styles.sparkRow}>
      {series.map((v, i) => (
        <View key={i} style={styles.sparkSlot}>
          <View
            style={[
              styles.sparkBar,
              v === null
                ? { height: 3, backgroundColor: "#e2e8f0" }
                : { height: Math.max(4, Math.round(v * 40)), backgroundColor: color },
            ]}
          />
        </View>
      ))}
    </View>
  );
}

export default function ExamReportScreen() {
  const router = useRouter();
  const [report, setReport] = useState<Report | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [problem, setProblem] = useState<{ message: string; retry: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const data = await examApi.report(5);
      setReport(data);
      setState("ready");
    } catch (e) {
      const info = errorInfo(e);
      if (info.school) return;
      setProblem({ message: info.message, retry: info.retry });
      setState("error");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const hasExams = !!report && report.exams.length > 0;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6366f1" />}
      >
        <Text style={styles.title}>My progress</Text>
        <Text style={styles.subtitle}>
          {hasExams ? `Based on your last ${report!.exams.length} exam${report!.exams.length > 1 ? "s" : ""}` : "Your exam trend will appear here"}
        </Text>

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

        {state === "ready" && !hasExams ? <Text style={styles.empty}>Take a few exams to see your progress here.</Text> : null}

        {state === "ready" && hasExams ? (
          <>
            <View style={styles.overallCard}>
              <Text style={styles.overallLabel}>Overall trend</Text>
              <Text style={[styles.overallTrend, { color: TREND_COLOR[report!.overall_trend] }]}>
                {TREND_LABEL[report!.overall_trend]}
              </Text>
              <Sparkline series={report!.exams.map((e) => e.accuracy)} color="#6366f1" />
              <View style={styles.axisRow}>
                {report!.exams.map((e) => (
                  <Text key={e.id} style={styles.axisLabel} numberOfLines={1}>
                    {formatWhen(e.submitted_at).split(",")[0]}
                  </Text>
                ))}
              </View>
            </View>

            <Text style={styles.sectionTitle}>By topic</Text>
            {report!.clusters.length === 0 ? (
              <Text style={styles.empty}>No topic breakdown is available for these exams.</Text>
            ) : null}
            {report!.clusters.map((c) => (
              <View key={c.topic} style={styles.clusterCard}>
                <View style={styles.clusterHeader}>
                  <Text style={styles.clusterTopic} numberOfLines={1}>{c.topic}</Text>
                  <Text style={[styles.clusterTrend, { color: TREND_COLOR[c.trend] }]}>{TREND_LABEL[c.trend]}</Text>
                </View>
                <Sparkline series={c.accuracy_by_exam} color={TREND_COLOR[c.trend]} />
              </View>
            ))}
          </>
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
  title: { fontSize: 24, fontWeight: "800", color: "#1e293b" },
  subtitle: { fontSize: 13, color: "#94a3b8", marginTop: 2, marginBottom: 16 },
  empty: { textAlign: "center", color: "#94a3b8", marginTop: 30 },
  errBox: { backgroundColor: "#fef2f2", borderWidth: 1, borderColor: "#fecaca", borderRadius: 10, padding: 12, marginBottom: 12 },
  errText: { color: "#dc2626", fontSize: 13 },

  overallCard: { backgroundColor: "#fff", borderRadius: 14, padding: 16, marginBottom: 20 },
  overallLabel: { fontSize: 12, color: "#94a3b8", fontWeight: "600" },
  overallTrend: { fontSize: 18, fontWeight: "800", marginTop: 2, marginBottom: 12 },

  sectionTitle: { fontSize: 15, fontWeight: "700", color: "#1e293b", marginBottom: 10 },
  clusterCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 10 },
  clusterHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8 },
  clusterTopic: { fontSize: 14, fontWeight: "700", color: "#1e293b", flex: 1 },
  clusterTrend: { fontSize: 12, fontWeight: "700" },

  sparkRow: { flexDirection: "row", height: 44, alignItems: "flex-end" },
  sparkSlot: { flex: 1, alignItems: "center", justifyContent: "flex-end" },
  sparkBar: { width: 10, borderRadius: 4 },
  axisRow: { flexDirection: "row", marginTop: 4 },
  axisLabel: { flex: 1, textAlign: "center", fontSize: 9, color: "#94a3b8" },

  backBtn: { alignItems: "center", marginTop: 10 },
  link: { color: "#6366f1", fontSize: 14, fontWeight: "600" },
});
