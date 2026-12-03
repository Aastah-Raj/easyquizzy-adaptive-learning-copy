import { useRouter } from 'expo-router';
import { Crown, Flame, LogOut, Trophy, Zap } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
// import { HistorySection } from '../../components/history-section';
import HistorySection from '../../components/history-section';
import { useAuth } from '../../hooks/useAuth';
import { profileApi, statsApi } from '../../lib/api';

// ---- Show / hide switches for the Profile screen ----------------------------------------------
// Nothing was deleted: the code is still here. To bring a part back, set its switch to true.
const SHOW_BADGES = false;     // the "Badges" box
const SHOW_MY_EXAMS = false;   // "My exams" (finished tests history)

export default function Profile() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const [stats, setStats] = useState<any>(null);
  const [badges, setBadges] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    statsApi.get().then(setStats).catch(() => {});
    if (SHOW_BADGES) profileApi.getBadges().then(setBadges).catch(() => {});
    if (user) setName(user.display_name ?? '');
  }, [user]);

  async function save() {
    setBusy(true);
    try {
      await profileApi.update(name);
      Alert.alert('Saved!', 'Profile updated.');
    } catch (err: any) {
      Alert.alert('Error', err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    await signOut();
    router.replace('/auth' as any);
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Profile</Text>
        <Text style={styles.email}>{user?.email ?? ''}</Text>

        {/* The student's school (set once with the school code; it can not be changed) */}
        {user?.school_name ? (
          <View style={styles.schoolCard}>
            <Text style={styles.schoolLabel}>Your school</Text>
            <Text style={styles.schoolName}>{user.school_name}</Text>
            <Text style={styles.schoolNote}>Your school can not be changed.</Text>
          </View>
        ) : null}

        <View style={styles.statsRow}>
          <StatCard icon={<Zap size={20} color="#6366f1" />} label="XP" value={stats?.xp ?? 0} />
          <StatCard icon={<Flame size={20} color="#f97316" />} label="Streak" value={stats?.current_streak ?? 0} />
          <StatCard icon={<Trophy size={20} color="#eab308" />} label="Level" value={stats?.level ?? 1} />
        </View>

        {/* Badges */}
        {SHOW_BADGES ? (
          <>
            <Text style={styles.sectionTitle}>Badges</Text>
            <View style={styles.card}>
              {badges.length === 0 ? (
                <Text style={styles.emptyText}>Take your first quiz to earn badges.</Text>
              ) : (
                <View style={styles.badgesRow}>
                  {badges.map((b, i) => (
                    <View key={i} style={styles.badgeItem}>
                      <Text style={styles.badgeEmoji}>{b.icon ?? '🏅'}</Text>
                      <Text style={styles.badgeName}>{b.name}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </>
        ) : null}

        {/* History of finished tests (saved on the server, still there after logout/login).
            There are no guest accounts any more, so isGuest is always false. */}
        {/* <HistorySection isGuest={false} /> */}
        {SHOW_MY_EXAMS ? <HistorySection /> : null}

        <View style={styles.card}>
          <Text style={styles.label}>Display name</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="Your name"
          />
          <TouchableOpacity style={[styles.saveBtn, busy && styles.saveBtnDisabled]} disabled={busy} onPress={save}>
            <Text style={styles.saveBtnText}>{busy ? 'Saving...' : 'Save changes'}</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.upgradeBtn} onPress={() => router.push('/pricing' as any)}>
          <Crown size={18} color="#fff" />
          <Text style={styles.upgradeBtnText}>Upgrade</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.signOutBtn} onPress={handleSignOut}>
          <LogOut size={18} color="#ef4444" />
          <Text style={styles.signOutText}>Sign out</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <View style={styles.statCard}>
      {icon}
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b', marginBottom: 4 },
  email: { fontSize: 14, color: '#64748b', marginBottom: 8 },
  schoolCard: { backgroundColor: '#eef2ff', borderWidth: 1, borderColor: '#c7d2fe', borderRadius: 14, padding: 14, marginBottom: 16 },
  schoolLabel: { fontSize: 11, fontWeight: '700', color: '#6366f1', marginBottom: 2 },
  schoolName: { fontSize: 16, fontWeight: '700', color: '#1e293b' },
  schoolNote: { fontSize: 12, color: '#64748b', marginTop: 4 },
  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 20 },
  statCard: { flex: 1, backgroundColor: '#fff', borderRadius: 16, padding: 14, alignItems: 'center', gap: 4, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  statValue: { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  statLabel: { fontSize: 11, color: '#64748b' },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 10 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 20, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  emptyText: { fontSize: 13, color: '#94a3b8' },
  badgesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  badgeItem: { alignItems: 'center', width: 64 },
  badgeEmoji: { fontSize: 28 },
  badgeName: { fontSize: 10, color: '#64748b', marginTop: 4, textAlign: 'center' },
  label: { fontSize: 13, fontWeight: '600', color: '#64748b', marginBottom: 8 },
  input: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 10, padding: 12, fontSize: 15, color: '#1e293b', marginBottom: 12 },
  saveBtn: { backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  saveBtnDisabled: { backgroundColor: '#c7d2fe' },
  saveBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  upgradeBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#6366f1', borderRadius: 14, paddingVertical: 14, marginBottom: 12 },
  upgradeBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  signOutBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: '#fee2e2', borderRadius: 14, paddingVertical: 14, backgroundColor: '#fff' },
  signOutText: { color: '#ef4444', fontWeight: '700', fontSize: 15 },
});