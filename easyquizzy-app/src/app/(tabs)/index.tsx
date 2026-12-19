import { useFocusEffect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { BookOpen, Flame, Newspaper, Swords, Trophy, Zap } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView, StyleSheet,
  Text,
  TouchableOpacity,
  View
} from "react-native";
import { useAuth } from "../../hooks/useAuth";
import { useStats } from "../../hooks/useStats";
import { statsApi } from "../../lib/api";
import { examApi } from "../../lib/exam-api";
import { ExamCard, errorInfo, formatMarks, formatWhen, markingText } from "../../lib/exam-utils";
import { POINTS_NAME } from "../../lib/labels";
import { useSettings } from "../../lib/settings";

// ---- Show / hide switches for the Home screen -------------------------------------------------
// Nothing was deleted: the code of each part is still here. To bring a part back, set its switch to true.
const SHOW_LEAGUE_CARD = false;   // the "BRO / League" card in the stats row
const SHOW_SCHOOL_EXAMS = false;  // "School exams" + History link + exam cards
const SHOW_LEADERBOARD = false;   // "Your school" leaderboard
const BATTLE_ENABLED = false;     // 1v1 battle card is greyed out and can not be tapped (for now)
const DAILY_TEST_ENABLED = false; // Daily Test card is greyed out and can not be tapped (for now). Set to true to bring it back.

interface Stats {
  xp: number;
  level: number;
  current_streak: number;
  league: string;
  weekly_xp: number;
}

interface LeaderRow {
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  xp: number;
  level: number;
  league: string;
  current_streak: number;
}

type Loadable = "loading" | "ready" | "error";
const TOP_N = 10; // the school's top 50 come from the server; 10 are shown until "Show all" is pressed

export default function HomeScreen() {
  const router = useRouter();
  const { user, serverWaking } = useAuth();
  // Coins / streak / level: shared with the rest of the app. The last known numbers show at once (no more "0" while
  // the server answers), and a fresh answer replaces them. They are shown HERE only (not in Profile).
  const { stats, refresh: load } = useStats();
  const { settings } = useSettings();
  const [refreshing, setRefreshing] = useState(false);

  // School exams (the exams of the student's own school)
  const [exams, setExams] = useState<ExamCard[]>([]);
  const [examsState, setExamsState] = useState<Loadable>("loading");
  const [examsProblem, setExamsProblem] = useState<{ message: string; retry: boolean } | null>(null);
  // Leaderboard of the student's own school
  const [board, setBoard] = useState<LeaderRow[]>([]);
  const [boardState, setBoardState] = useState<Loadable>("loading");
  const [boardProblem, setBoardProblem] = useState<{ message: string; retry: boolean } | null>(null);
  const [showAll, setShowAll] = useState(false);

  const loadExams = async () => {
    setExamsProblem(null);
    try {
      setExams((await examApi.available()) ?? []);
      setExamsState("ready");
    } catch (e) {
      const info = errorInfo(e);
      if (info.school) return; // the school screen opens by itself
      setExamsProblem({ message: info.message, retry: info.retry });
      setExamsState("error");
    }
  };

  const loadBoard = async () => {
    setBoardProblem(null);
    try {
      setBoard((await statsApi.getLeaderboard()) ?? []);
      setBoardState("ready");
    } catch (e) {
      const info = errorInfo(e);
      if (info.school) return;
      setBoardProblem({ message: info.message, retry: info.retry });
      setBoardState("error");
    }
  };

  // Only load what is shown (no useless server calls for the hidden parts)
  useEffect(() => {
    load();
    if (SHOW_SCHOOL_EXAMS) loadExams();
    if (SHOW_LEADERBOARD) loadBoard();
  }, []);

  // Every time Home comes back on screen (for example after a practice) the Coins are asked again
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      load(),
      SHOW_SCHOOL_EXAMS ? loadExams() : Promise.resolve(),
      SHOW_LEADERBOARD ? loadBoard() : Promise.resolve(),
    ]);
    setRefreshing(false);
  };

  const xpToNext = 100 - ((stats?.xp ?? 0) % 100);
  const progress = ((stats?.xp ?? 0) % 100) / 100;

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6366f1" />}
    >
      {/* The server is asleep / not reachable: the person stays signed in, the numbers below may be old */}
      {serverWaking ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>The server is waking up. Some things may take a minute to load.</Text>
        </View>
      ) : null}

      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.greeting}>Welcome back</Text>
        <Text style={styles.name}>{user?.display_name ?? "Quizzer"} 👋</Text>
        {user?.school_name ? <Text style={styles.school}>{user.school_name}</Text> : null}
      </View>

      {/* XP Card */}
      <View style={styles.xpCard}>
        <View style={styles.xpRow}>
          <Text style={styles.level}>Level {stats?.level ?? 1} · {(stats?.league ?? "BRONZE").toUpperCase()}</Text>
          <Text style={styles.xpText}>{stats?.xp ?? 0} {POINTS_NAME}</Text>
        </View>
        <View style={styles.progressBg}>
          <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
        </View>
        <Text style={styles.xpHint}>{xpToNext} {POINTS_NAME} to level {(stats?.level ?? 1) + 1}</Text>

        <TouchableOpacity style={styles.startBtn} onPress={() => router.push("/(tabs)/practice" as any)}>
          <Text style={styles.startBtnText}>Start exam</Text>
        </TouchableOpacity>
      </View>

      {/* Stats Row */}
      <View style={styles.statsRow}>
        <StatCard icon={<Flame size={20} color="#f97316" />} label="Streak" value={stats?.current_streak ?? 0} />
        <StatCard icon={<Zap size={20} color="#6366f1" />} label="This week" value={stats?.weekly_xp ?? 0} />
        {SHOW_LEAGUE_CARD ? (
          <StatCard icon={<Trophy size={20} color="#eab308" />} label="League" value={(stats?.league ?? "BRO").slice(0, 3).toUpperCase()} />
        ) : null}
      </View>

      {/* School exams: only the exams of the student's own school. Start / Resume only when the server says can_start. */}
      {SHOW_SCHOOL_EXAMS ? (
        <>
          <View style={styles.sectionRow}>
            <Text style={styles.sectionTitleInline}>School exams</Text>
            <TouchableOpacity onPress={() => router.push("/exams/history" as any)}>
              <Text style={styles.link}>History</Text>
            </TouchableOpacity>
          </View>
          {examsState === "loading" ? (
            <View style={styles.statusRow}>
              <ActivityIndicator size="small" color="#6366f1" />
              <Text style={styles.statusText}>Loading exams... the first load can take 1-2 minutes.</Text>
            </View>
          ) : null}
          {examsState === "error" && examsProblem ? (
            <View style={styles.errBox}>
              <Text style={styles.errText}>{examsProblem.message}</Text>
              {examsProblem.retry ? (
                <TouchableOpacity onPress={() => { setExamsState("loading"); loadExams(); }}>
                  <Text style={styles.link}>Try again</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
          {examsState === "ready" && exams.length === 0 ? (
            <Text style={styles.empty}>No exams for your school right now.</Text>
          ) : null}
          {exams.map((e) => (
            <ExamItem
              key={e.id}
              exam={e}
              onOpen={() => router.push(`/exams/${e.id}` as any)}
              onResult={() => e.last_attempt && router.push(`/exams/result/${e.last_attempt.attempt_id}` as any)}
            />
          ))}
        </>
      ) : null}

      {/* Quick Start */}
      <Text style={styles.sectionTitle}>Quick start</Text>
      <View style={styles.quickGrid}>
        <QuickCard
          icon={<Newspaper size={22} color={DAILY_TEST_ENABLED ? "#6366f1" : "#94a3b8"} />}
          title="Daily Test"
          desc={DAILY_TEST_ENABLED ? (settings.showQuestionCounts ? "10 fresh questions" : "Today's test") : "Coming soon"}
          disabled={!DAILY_TEST_ENABLED}
          onPress={() => router.push("/(tabs)/gk" as any)}
        />
        <QuickCard
          icon={<BookOpen size={22} color="#6366f1" />}
          title="English Proficiency"
          desc="Pick what to drill"
          onPress={() => router.push("/(tabs)/practice" as any)}
        />
        <QuickCard
          icon={<Swords size={22} color={BATTLE_ENABLED ? "#6366f1" : "#94a3b8"} />}
          title="1v1 battle"
          desc={BATTLE_ENABLED ? "Live multiplayer" : "Coming soon"}
          disabled={!BATTLE_ENABLED}
          onPress={() => router.push("/(tabs)/battle" as any)}
        />
      </View>

      {/* Leaderboard: the top students of the student's OWN school */}
      {SHOW_LEADERBOARD ? (
        <>
          <Text style={styles.sectionTitle}>Your school</Text>
          <Text style={styles.boardSub}>Leaderboard · top students by {POINTS_NAME}</Text>
          {boardState === "loading" ? <ActivityIndicator size="small" color="#6366f1" style={{ marginVertical: 12 }} /> : null}
          {boardState === "error" && boardProblem ? (
            <View style={styles.errBox}>
              <Text style={styles.errText}>{boardProblem.message}</Text>
              {boardProblem.retry ? (
                <TouchableOpacity onPress={() => { setBoardState("loading"); loadBoard(); }}>
                  <Text style={styles.link}>Try again</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
          {boardState === "ready" && board.length === 0 ? (
            <Text style={styles.empty}>No one from your school yet</Text>
          ) : null}
          {board.slice(0, showAll ? board.length : TOP_N).map((r, i) => (
            <LeaderItem key={r.user_id} row={r} rank={i + 1} mine={r.user_id === user?.id} />
          ))}
          {board.length > TOP_N ? (
            <TouchableOpacity style={styles.showAll} onPress={() => setShowAll((v) => !v)}>
              <Text style={styles.link}>{showAll ? "Show top 10" : `Show all ${board.length}`}</Text>
            </TouchableOpacity>
          ) : null}
        </>
      ) : null}
    </ScrollView>
    </SafeAreaView>
  );
}

function ExamItem({ exam, onOpen, onResult }: { exam: ExamCard; onOpen: () => void; onResult: () => void }) {
  const resume = !!exam.in_progress_attempt_id;
  const stateLabel = exam.state === "open" ? "Open" : exam.state === "upcoming" ? "Not open yet" : "Ended";
  return (
    <View style={styles.examCard}>
      <View style={styles.examTop}>
        <Text style={styles.examName} numberOfLines={2}>{exam.name}</Text>
        <Text style={[styles.badge, exam.state === "open" && styles.badgeOpen]}>{stateLabel}</Text>
      </View>
      {exam.description ? <Text style={styles.examDesc}>{exam.description}</Text> : null}
      <Text style={styles.examMeta}>
        {exam.question_count} questions · {exam.duration_minutes ? `${exam.duration_minutes} min` : "no time limit"} · {markingText(exam.marking, exam.negative_marking)}
      </Text>
      {exam.opens_at ? <Text style={styles.examMeta}>Opens: {formatWhen(exam.opens_at)}</Text> : null}
      {exam.closes_at ? <Text style={styles.examMeta}>Closes: {formatWhen(exam.closes_at)}</Text> : null}
      <Text style={styles.examMeta}>Attempts used: {exam.attempts_used}{exam.max_attempts ? ` of ${exam.max_attempts}` : ""}</Text>
      {exam.last_attempt ? (
        <TouchableOpacity onPress={onResult}>
          <Text style={styles.link}>Last result: {formatMarks(exam.last_attempt.marks)} / {formatMarks(exam.last_attempt.max_marks)}</Text>
        </TouchableOpacity>
      ) : null}
      {exam.can_start ? (
        <TouchableOpacity style={styles.examBtn} onPress={onOpen}>
          <Text style={styles.examBtnText}>{resume ? "Resume" : "Start"}</Text>
        </TouchableOpacity>
      ) : (
        <Text style={styles.reason}>{exam.reason ?? "You can not start this exam now."}</Text>
      )}
    </View>
  );
}

function LeaderItem({ row, rank, mine }: { row: LeaderRow; rank: number; mine: boolean }) {
  const name = row.display_name || "Student";
  return (
    <View style={[styles.leaderRow, mine && styles.leaderMine]}>
      <Text style={styles.rank}>{rank}</Text>
      {row.avatar_url ? (
        <Image source={{ uri: row.avatar_url }} style={styles.avatar} />
      ) : (
        <View style={[styles.avatar, styles.avatarFallback]}>
          <Text style={styles.avatarLetter}>{name.charAt(0).toUpperCase()}</Text>
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={styles.leaderName} numberOfLines={1}>{name}{mine ? " (you)" : ""}</Text>
        <Text style={styles.leaderMeta}>Level {row.level} · {row.league}</Text>
      </View>
      <Text style={styles.leaderXp}>{row.xp} {POINTS_NAME}</Text>
    </View>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: number | string }) {
  return (
    <View style={styles.statCard}>
      {icon}
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function QuickCard({ icon, title, desc, onPress, disabled }: { icon: React.ReactNode; title: string; desc: string; onPress: () => void; disabled?: boolean }) {
  return (
    <TouchableOpacity
      style={[styles.quickCard, disabled && styles.quickCardDisabled]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={disabled ? 1 : 0.7}
    >
      <View style={[styles.quickIcon, disabled && styles.quickIconDisabled]}>{icon}</View>
      <View style={styles.quickText}>
        <Text style={[styles.quickTitle, disabled && styles.quickTitleDisabled]}>{title}</Text>
        <Text style={styles.quickDesc}>{desc}</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  content: { padding: 20, paddingBottom: 40 },
  banner: {
    backgroundColor: "#eef2ff",
    borderWidth: 1,
    borderColor: "#c7d2fe",
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  bannerText: { color: "#4338ca", fontSize: 13, fontWeight: "500" },
  header: { marginBottom: 20 },
  greeting: { fontSize: 14, color: "#64748b" },
  name: { fontSize: 24, fontWeight: "800", color: "#1e293b" },
  school: { fontSize: 13, color: "#6366f1", fontWeight: "600", marginTop: 4 },
  xpCard: {
    backgroundColor: "#6366f1",
    borderRadius: 20,
    padding: 20,
    marginBottom: 16,
  },
  xpRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 10 },
  level: { color: "#e0e7ff", fontSize: 13, fontWeight: "600" },
  xpText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  progressBg: { height: 8, backgroundColor: "#818cf8", borderRadius: 4, marginBottom: 6 },
  progressFill: { height: 8, backgroundColor: "#fff", borderRadius: 4 },
  xpHint: { color: "#c7d2fe", fontSize: 12, marginBottom: 16 },
  startBtn: {
    backgroundColor: "#fff",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  startBtnText: { color: "#6366f1", fontWeight: "700", fontSize: 15 },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 24 },
  statCard: {
    flex: 1,
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 14,
    alignItems: "center",
    gap: 4,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  statValue: { fontSize: 20, fontWeight: "800", color: "#1e293b" },
  statLabel: { fontSize: 11, color: "#64748b" },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: "#64748b", marginBottom: 10 },
  sectionTitleInline: { fontSize: 14, fontWeight: "700", color: "#64748b" },
  sectionRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  link: { color: "#6366f1", fontSize: 13, fontWeight: "600" },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  statusText: { fontSize: 12, color: "#64748b", flexShrink: 1 },
  errBox: { backgroundColor: "#fef2f2", borderWidth: 1, borderColor: "#fecaca", borderRadius: 10, padding: 12, marginBottom: 12 },
  errText: { color: "#dc2626", fontSize: 13, marginBottom: 4 },
  empty: { color: "#94a3b8", fontSize: 13, textAlign: "center", marginVertical: 14 },
  examCard: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 10, shadowColor: "#000", shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  examTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 4 },
  examName: { flex: 1, fontSize: 16, fontWeight: "800", color: "#1e293b" },
  badge: { fontSize: 11, fontWeight: "700", color: "#64748b", backgroundColor: "#f1f5f9", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, overflow: "hidden" },
  badgeOpen: { color: "#15803d", backgroundColor: "#dcfce7" },
  examDesc: { fontSize: 12, color: "#64748b", marginBottom: 4 },
  examMeta: { fontSize: 12, color: "#64748b", marginTop: 2 },
  examBtn: { backgroundColor: "#6366f1", borderRadius: 12, paddingVertical: 11, alignItems: "center", marginTop: 12 },
  examBtnText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  reason: { fontSize: 12, color: "#b45309", marginTop: 10, fontWeight: "600" },
  boardSub: { fontSize: 12, color: "#94a3b8", marginTop: -6, marginBottom: 10 },
  leaderRow: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#fff", borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12, marginBottom: 6 },
  leaderMine: { backgroundColor: "#eef2ff", borderWidth: 1.5, borderColor: "#6366f1" },
  rank: { width: 24, fontSize: 14, fontWeight: "800", color: "#64748b", textAlign: "center" },
  avatar: { width: 34, height: 34, borderRadius: 17 },
  avatarFallback: { backgroundColor: "#c7d2fe", alignItems: "center", justifyContent: "center" },
  avatarLetter: { color: "#4338ca", fontWeight: "800" },
  leaderName: { fontSize: 14, fontWeight: "700", color: "#1e293b" },
  leaderMeta: { fontSize: 11, color: "#94a3b8", marginTop: 1 },
  leaderXp: { fontSize: 13, fontWeight: "800", color: "#6366f1" },
  showAll: { alignItems: "center", paddingVertical: 10 },
  quickGrid: { gap: 10 },
  quickCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 16,
    gap: 14,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  quickCardDisabled: { opacity: 0.5, backgroundColor: "#f1f5f9" },
  quickIcon: {
    width: 44,
    height: 44,
    backgroundColor: "#eef2ff",
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  quickIconDisabled: { backgroundColor: "#e2e8f0" },
  quickText: { flex: 1 },
  quickTitle: { fontSize: 15, fontWeight: "700", color: "#1e293b" },
  quickTitleDisabled: { color: "#94a3b8" },
  quickDesc: { fontSize: 12, color: "#64748b", marginTop: 2 },
});