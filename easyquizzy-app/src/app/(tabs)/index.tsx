import { useRouter } from "expo-router";
import { BookOpen, Flame, Newspaper, Swords, Trophy, Zap } from "lucide-react-native";
import { useEffect, useState } from "react";
import {
    RefreshControl,
    ScrollView, StyleSheet,
    Text,
    TouchableOpacity,
    View
} from "react-native";
import { useAuth } from "../../hooks/useAuth";
import { statsApi } from "../../lib/api";

interface Stats {
  xp: number;
  level: number;
  current_streak: number;
  league: string;
  weekly_xp: number;
}

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = async () => {
    try {
      const data = await statsApi.get();
      setStats(data);
    } catch {}
  };

  useEffect(() => { load(); }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const xpToNext = 100 - ((stats?.xp ?? 0) % 100);
  const progress = ((stats?.xp ?? 0) % 100) / 100;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6366f1" />}
    >
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.greeting}>Welcome back</Text>
        <Text style={styles.name}>{user?.display_name ?? "Quizzer"} 👋</Text>
      </View>

      {/* XP Card */}
      <View style={styles.xpCard}>
        <View style={styles.xpRow}>
          <Text style={styles.level}>Level {stats?.level ?? 1} · {(stats?.league ?? "BRONZE").toUpperCase()}</Text>
          <Text style={styles.xpText}>{stats?.xp ?? 0} XP</Text>
        </View>
        <View style={styles.progressBg}>
          <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
        </View>
        <Text style={styles.xpHint}>{xpToNext} XP to level {(stats?.level ?? 1) + 1}</Text>

        <TouchableOpacity style={styles.startBtn} onPress={() => router.push("/(tabs)/practice" as any)}>
          <Text style={styles.startBtnText}>Start exam</Text>
        </TouchableOpacity>
      </View>

      {/* Stats Row */}
      <View style={styles.statsRow}>
        <StatCard icon={<Flame size={20} color="#f97316" />} label="Streak" value={stats?.current_streak ?? 0} />
        <StatCard icon={<Zap size={20} color="#6366f1" />} label="This week" value={stats?.weekly_xp ?? 0} />
        <StatCard icon={<Trophy size={20} color="#eab308" />} label="League" value={(stats?.league ?? "BRO").slice(0, 3).toUpperCase()} />
      </View>

      {/* Quick Start */}
      <Text style={styles.sectionTitle}>Quick start</Text>
      <View style={styles.quickGrid}>
        <QuickCard
          icon={<Newspaper size={22} color="#6366f1" />}
          title="Daily GK quiz"
          desc="5 fresh questions"
          onPress={() => router.push("/(tabs)/gk" as any)}
        />
        <QuickCard
          icon={<BookOpen size={22} color="#6366f1" />}
          title="Practice by topic"
          desc="Pick what to drill"
          onPress={() => router.push("/(tabs)/practice" as any)}
        />
        <QuickCard
          icon={<Swords size={22} color="#6366f1" />}
          title="1v1 battle"
          desc="Live multiplayer"
          onPress={() => router.push("/(tabs)/battle" as any)}
        />
      </View>
    </ScrollView>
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

function QuickCard({ icon, title, desc, onPress }: { icon: React.ReactNode; title: string; desc: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.quickCard} onPress={onPress}>
      <View style={styles.quickIcon}>{icon}</View>
      <View style={styles.quickText}>
        <Text style={styles.quickTitle}>{title}</Text>
        <Text style={styles.quickDesc}>{desc}</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  content: { padding: 20, paddingBottom: 40 },
  header: { marginBottom: 20 },
  greeting: { fontSize: 14, color: "#64748b" },
  name: { fontSize: 24, fontWeight: "800", color: "#1e293b" },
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
  quickIcon: {
    width: 44,
    height: 44,
    backgroundColor: "#eef2ff",
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  quickText: { flex: 1 },
  quickTitle: { fontSize: 15, fontWeight: "700", color: "#1e293b" },
  quickDesc: { fontSize: 12, color: "#64748b", marginTop: 2 },
});