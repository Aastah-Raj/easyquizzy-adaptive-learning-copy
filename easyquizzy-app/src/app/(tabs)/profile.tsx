import { useRouter } from 'expo-router';
import { Flame, LogOut, ShieldCheck, Trophy, Zap } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAuth } from '../../hooks/useAuth';
import { profileApi, statsApi } from '../../lib/api';

export default function Profile() {
  const router = useRouter();
  const { user, isAdmin, signOut } = useAuth();
  const [stats, setStats] = useState<any>(null);
  const [badges, setBadges] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    statsApi.get().then(setStats).catch(() => {});
    profileApi.getBadges().then(setBadges).catch(() => {});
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
        <Text style={styles.email}>{user?.email ?? 'Guest'}</Text>
        {isAdmin && (
          <View style={styles.roleBadge}>
            <ShieldCheck size={13} color="#6366f1" />
            <Text style={styles.roleBadgeText}>admin</Text>
          </View>
        )}

        <View style={styles.statsRow}>
          <StatCard icon={<Zap size={20} color="#6366f1" />} label="XP" value={stats?.xp ?? 0} />
          <StatCard icon={<Flame size={20} color="#f97316" />} label="Streak" value={stats?.current_streak ?? 0} />
          <StatCard icon={<Trophy size={20} color="#eab308" />} label="Level" value={stats?.level ?? 1} />
        </View>

        {/* Badges */}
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

        {/* Admin Panel */}
        {isAdmin && (
          <>
            <Text style={styles.sectionTitle}>Admin Panel</Text>
            <View style={styles.card}>
              <TouchableOpacity style={styles.adminLink} onPress={() => router.push('/admin' as any)}>
                <Text style={styles.adminLinkText}>AI Question Generation</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.adminLink} onPress={() => router.push('/admin' as any)}>
                <Text style={styles.adminLinkText}>Cohort Dashboard</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.adminLink} onPress={() => router.push('/admin' as any)}>
                <Text style={styles.adminLinkText}>Billing Plans</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.adminLink, { borderBottomWidth: 0 }]} onPress={() => router.push('/admin' as any)}>
                <Text style={styles.adminLinkText}>Recommendations</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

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
  roleBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: '#eef2ff', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, marginBottom: 16 },
  roleBadgeText: { fontSize: 11, fontWeight: '700', color: '#6366f1' },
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
  adminLink: { paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  adminLinkText: { fontSize: 14, fontWeight: '600', color: '#1e293b' },
  signOutBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: '#fee2e2', borderRadius: 14, paddingVertical: 14, backgroundColor: '#fff' },
  signOutText: { color: '#ef4444', fontWeight: '700', fontSize: 15 },
});