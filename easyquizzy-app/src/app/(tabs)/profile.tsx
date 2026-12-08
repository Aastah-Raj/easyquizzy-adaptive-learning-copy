import { useFocusEffect, useRouter } from 'expo-router';
import { Crown, Flame, LogOut, Trophy, Zap } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Alert, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
// import { HistorySection } from '../../components/history-section';
import { useRef } from 'react';
import HistorySection from '../../components/history-section';
import { useAuth } from '../../hooks/useAuth';
import { profileApi, statsApi } from '../../lib/api';
import { POINTS_NAME } from '../../lib/labels';
import { loadPractice, PracticeRecord, Tally } from '../../lib/progress';

// ---- Show / hide switches for the Profile screen ----------------------------------------------
// Nothing was deleted: the code is still here. To bring a part back, set its switch to true.
const SHOW_BADGES = false;     // the "Badges" box
const SHOW_MY_EXAMS = false;   // "My exams" (finished tests history)
const SHOW_MY_PROGRESS = true; // "My Progress": scores and trends of the practices, saved on this phone

export default function Profile() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const [stats, setStats] = useState<any>(null);
  const [badges, setBadges] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [records, setRecords] = useState<PracticeRecord[]>([]);   // finished practices of this student (saved on the phone)

  // read the history every time the Profile tab is opened, so a practice that was just finished shows up
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      if (user?.id) {
        loadPractice(String(user.id)).then((r) => { if (alive) setRecords(r); });
      }
      return () => { alive = false; };
    }, [user?.id])
  );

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
          <StatCard icon={<Zap size={20} color="#6366f1" />} label={POINTS_NAME} value={stats?.xp ?? 0} />
          <StatCard icon={<Flame size={20} color="#f97316" />} label="Streak" value={stats?.current_streak ?? 0} />
          <StatCard icon={<Trophy size={20} color="#eab308" />} label="Level" value={stats?.level ?? 1} />
        </View>

        {SHOW_MY_PROGRESS ? <MyProgress records={records} /> : null}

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

// ---- My Progress: past practice scores and trends (all read from the phone) ----
const LEVEL_ORDER = ['PRE_A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const levelName = (code: string) => (code === 'PRE_A1' ? 'Pre-A1' : code);
const subjectName = (code: string) => code.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const modeName = (mode: string) => (mode === 'adaptive' ? 'Adaptive' : mode === 'exam' ? 'Mock exam' : 'Quick');
const dateText = (ms: number) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const pctOf = (right: number, shown: number) => (shown > 0 ? Math.round((right / shown) * 100) : 0);
// green = strong, amber = so-so, red = weak
const colorFor = (p: number) => (p >= 70 ? '#10b981' : p >= 40 ? '#f59e0b' : '#ef4444');

function mergeTallies(records: PracticeRecord[], key: 'byLevel' | 'bySubject' | 'byTopic'): Record<string, Tally> {
  const out: Record<string, Tally> = {};
  for (const r of records) {
    for (const [code, t] of Object.entries(r[key] ?? {})) {
      out[code] = out[code] ?? { right: 0, shown: 0 };
      out[code].right += t.right;
      out[code].shown += t.shown;
    }
  }
  return out;
}

// stacked = the label sits on its own line above the bar (for long names such as "Prepositions & phrasal verbs")
function BarRow({ label, right, shown, stacked }: { label: string; right: number; shown: number; stacked?: boolean }) {
  const p = pctOf(right, shown);
  const bar = (
    <>
      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: `${Math.max(p, 2)}%`, backgroundColor: colorFor(p) }]} />
      </View>
      <Text style={styles.barValue}>{p}%</Text>
      <Text style={styles.barCount}>{right}/{shown}</Text>
    </>
  );
  if (stacked) {
    return (
      <View style={{ marginBottom: 8 }}>
        <Text style={styles.barLabelWide}>{label}</Text>
        <View style={[styles.barRow, { marginBottom: 0 }]}>{bar}</View>
      </View>
    );
  }
  return (
    <View style={styles.barRow}>
      <Text style={styles.barLabel} numberOfLines={1}>{label}</Text>
      {bar}
    </View>
  );
}

function MyProgress({ records }: { records: PracticeRecord[] }) {
  const [showAll, setShowAll] = useState(false);
  const [showAllTopics, setShowAllTopics] = useState(false);

  if (records.length === 0) {
    return (
      <>
        <Text style={styles.sectionTitle}>My Progress</Text>
        <View style={styles.card}>
          <Text style={styles.emptyText}>Finish a practice to see your scores and progress here.</Text>
        </View>
      </>
    );
  }

  const percents = records.map((r) => pctOf(r.score, r.total));           // newest first
  const totalRight = records.reduce((s, r) => s + r.score, 0);
  const totalShown = records.reduce((s, r) => s + r.total, 0);
  const avg = pctOf(totalRight, totalShown);
  const best = Math.max(...percents);
  const last = records.slice(0, 10).reverse();                              // oldest on the left, newest on the right

  // trend: the 3 newest practices against the 3 before them
  let trend: string | null = null;
  if (records.length >= 4) {
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const diff = mean(percents.slice(0, 3)) - mean(percents.slice(3, 6));
    trend = diff >= 5 ? 'Improving ⬆️' : diff <= -5 ? 'Dropping ⬇️' : 'Steady ➡️';
  }

  const levels = mergeTallies(records, 'byLevel');
  const levelCodes = [
    ...LEVEL_ORDER.filter((c) => levels[c]),
    ...Object.keys(levels).filter((c) => !LEVEL_ORDER.includes(c)),
  ];
  const subjects = mergeTallies(records, 'bySubject');
  const subjectCodes = Object.keys(subjects);
  const listed = records.slice(0, showAll ? 30 : 5);

  // topics, the weakest first (a tie goes to the topic with more answers)
  const topics = mergeTallies(records, 'byTopic');
  const topicCodes = Object.keys(topics).sort(
    (a, b) => pctOf(topics[a].right, topics[a].shown) - pctOf(topics[b].right, topics[b].shown) || topics[b].shown - topics[a].shown
  );
  const topicsShown = showAllTopics ? topicCodes : topicCodes.slice(0, 6);

  return (
    <>
      <Text style={styles.sectionTitle}>My Progress</Text>
      <View style={styles.card}>
        <View style={styles.progSummary}>
          <View style={styles.progBox}><Text style={styles.progNum}>{records.length}</Text><Text style={styles.progCap}>Practices</Text></View>
          <View style={styles.progBox}><Text style={[styles.progNum, { color: colorFor(avg) }]}>{avg}%</Text><Text style={styles.progCap}>Average</Text></View>
          <View style={styles.progBox}><Text style={[styles.progNum, { color: colorFor(best) }]}>{best}%</Text><Text style={styles.progCap}>Best</Text></View>
        </View>
        {trend ? <Text style={styles.trendText}>Trend: {trend}</Text> : null}

        <Text style={styles.progLabel}>Last {last.length} practice{last.length === 1 ? '' : 's'} (score %)</Text>
        <View style={styles.trendRow}>
          {last.map((r) => {
            const p = pctOf(r.score, r.total);
            return (
              <View key={r.id} style={styles.trendCol}>
                <Text style={styles.trendPct}>{p}</Text>
                <View style={[styles.trendBar, { height: Math.max(4, p * 0.7), backgroundColor: colorFor(p) }]} />
              </View>
            );
          })}
        </View>
        <Text style={styles.progHint}>Oldest on the left, newest on the right</Text>

        <Text style={styles.progLabel}>By level</Text>
        {levelCodes.map((c) => <BarRow key={c} label={levelName(c)} right={levels[c].right} shown={levels[c].shown} />)}

        {subjectCodes.length > 1 ? (
          <>
            <Text style={styles.progLabel}>By subject</Text>
            {subjectCodes.map((c) => <BarRow key={c} label={subjectName(c)} right={subjects[c].right} shown={subjects[c].shown} />)}
          </>
        ) : null}

        {topicCodes.length > 0 ? (
          <>
            <Text style={styles.progLabel}>By topic (weakest first)</Text>
            {topicsShown.map((c) => <BarRow key={c} label={c} right={topics[c].right} shown={topics[c].shown} stacked />)}
            <Text style={styles.progHint}>More practice makes this more accurate.</Text>
            {topicCodes.length > 6 ? (
              <TouchableOpacity onPress={() => setShowAllTopics((v) => !v)} style={styles.showMoreBtn}>
                <Text style={styles.showMoreText}>{showAllTopics ? 'Show fewer topics' : `Show all topics (${topicCodes.length})`}</Text>
              </TouchableOpacity>
            ) : null}
          </>
        ) : null}

        <Text style={styles.progLabel}>Recent practices</Text>
        {listed.map((r) => {
          const p = pctOf(r.score, r.total);
          return (
            <View key={r.id} style={styles.recentRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.recentTitle}>{modeName(r.mode)} · {r.levelLabel}</Text>
                <Text style={styles.recentSub}>
                  {dateText(r.at)}{r.path && r.path.length > 0 ? `  ·  Levels: ${r.path.join(' → ')}` : ''}
                </Text>
              </View>
              <View style={[styles.recentPill, { backgroundColor: colorFor(p) }]}>
                <Text style={styles.recentPillText}>{r.score}/{r.total}</Text>
              </View>
            </View>
          );
        })}
        {records.length > 5 ? (
          <TouchableOpacity onPress={() => setShowAll((v) => !v)} style={styles.showMoreBtn}>
            <Text style={styles.showMoreText}>{showAll ? 'Show fewer' : `Show more (${Math.min(records.length, 30)})`}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </>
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

  // My Progress
  progSummary: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  progBox: { flex: 1, alignItems: 'center' },
  progNum: { fontSize: 22, fontWeight: '800', color: '#1e293b' },
  progCap: { fontSize: 11, color: '#64748b', marginTop: 2 },
  trendText: { textAlign: 'center', fontSize: 13, fontWeight: '700', color: '#4338ca', marginTop: 6 },
  progLabel: { fontSize: 12, fontWeight: '800', color: '#64748b', marginTop: 18, marginBottom: 8 },
  progHint: { fontSize: 10, color: '#94a3b8', marginTop: 4 },
  trendRow: { flexDirection: 'row', alignItems: 'flex-end', height: 100, gap: 6 },
  trendCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  trendPct: { fontSize: 9, color: '#64748b', marginBottom: 2 },
  trendBar: { width: '70%', borderRadius: 4 },
  barRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 8 },
  barLabel: { width: 64, fontSize: 12, fontWeight: '600', color: '#334155' },
  barLabelWide: { fontSize: 12, fontWeight: '600', color: '#334155', marginBottom: 4 },
  barTrack: { flex: 1, height: 8, backgroundColor: '#e2e8f0', borderRadius: 4, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  barValue: { width: 36, textAlign: 'right', fontSize: 12, fontWeight: '800', color: '#1e293b' },
  barCount: { width: 40, textAlign: 'right', fontSize: 10, color: '#94a3b8' },
  recentRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9', gap: 10 },
  recentTitle: { fontSize: 13, fontWeight: '700', color: '#1e293b' },
  recentSub: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  recentPill: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  recentPillText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  showMoreBtn: { alignItems: 'center', paddingTop: 10 },
  showMoreText: { color: '#6366f1', fontSize: 13, fontWeight: '700' },
});// import { HistorySection } from '../../components/history-section';
import { patchUser } from '../../hooks/useAuth';
import { authApi } from '../../lib/api';

// ---- Show / hide switches for the Profile screen ----------------------------------------------
// Nothing was deleted: the code is still here. To bring a part back, set its switch to true.
const SHOW_BADGES = false;     // the "Badges" box
const SHOW_MY_EXAMS = false;   // "My exams" (finished tests history)
const SHOW_MY_PROGRESS = true; // "My Progress": scores and trends of the practices, saved on this phone

export default function Profile() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const [stats, setStats] = useState<any>(null);
  const [badges, setBadges] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [records, setRecords] = useState<PracticeRecord[]>([]);   // finished practices of this student (saved on the phone)

  // read the history every time the Profile tab is opened, so a practice that was just finished shows up
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      if (user?.id) {
        loadPractice(String(user.id)).then((r) => { if (alive) setRecords(r); });
      }
      return () => { alive = false; };
    }, [user?.id])
  );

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

        {/* The student's school (optional): shown here, and it can be added or changed with the school code */}
        <SchoolCard schoolName={user?.school_name ?? null} hasSchool={!!user?.school_id} />

        <View style={styles.statsRow}>
          <StatCard icon={<Zap size={20} color="#6366f1" />} label={POINTS_NAME} value={stats?.xp ?? 0} />
          <StatCard icon={<Flame size={20} color="#f97316" />} label="Streak" value={stats?.current_streak ?? 0} />
          <StatCard icon={<Trophy size={20} color="#eab308" />} label="Level" value={stats?.level ?? 1} />
        </View>

        {SHOW_MY_PROGRESS ? <MyProgress records={records} /> : null}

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

// ---- My Progress: past practice scores and trends (all read from the phone) ----
const LEVEL_ORDER = ['PRE_A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TOPICS_SHOWN = 6;   // "By topic" shows this many (the weakest first); the rest opens with "Show all topics"

const levelName = (code: string) => (code === 'PRE_A1' ? 'Pre-A1' : code);
const subjectName = (code: string) => code.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const modeName = (mode: string) => (mode === 'adaptive' ? 'Adaptive' : mode === 'exam' ? 'Mock exam' : 'Quick');
const dateText = (ms: number) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const pctOf = (right: number, shown: number) => (shown > 0 ? Math.round((right / shown) * 100) : 0);
// green = strong, amber = so-so, red = weak
const colorFor = (p: number) => (p >= 70 ? '#10b981' : p >= 40 ? '#f59e0b' : '#ef4444');

function mergeTallies(records: PracticeRecord[], key: 'byLevel' | 'bySubject' | 'byTopic'): Record<string, Tally> {
  const out: Record<string, Tally> = {};
  for (const r of records) {
    for (const [code, t] of Object.entries(r[key] ?? {})) {
      out[code] = out[code] ?? { right: 0, shown: 0 };
      out[code].right += t.right;
      out[code].shown += t.shown;
    }
  }
  return out;
}

function BarRow({ label, right, shown, wide }: { label: string; right: number; shown: number; wide?: boolean }) {
  const p = pctOf(right, shown);
  return (
    <View style={styles.barRow}>
      <Text style={[styles.barLabel, wide && styles.barLabelWide]} numberOfLines={1}>{label}</Text>
      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: `${Math.max(p, 2)}%`, backgroundColor: colorFor(p) }]} />
      </View>
      <Text style={styles.barValue}>{p}%</Text>
      <Text style={styles.barCount}>{right}/{shown}</Text>
    </View>
  );
}

function MyProgress({ records }: { records: PracticeRecord[] }) {
  const [showAll, setShowAll] = useState(false);
  const [showAllTopics, setShowAllTopics] = useState(false);

  if (records.length === 0) {
    return (
      <>
        <Text style={styles.sectionTitle}>My Progress</Text>
        <View style={styles.card}>
          <Text style={styles.emptyText}>Finish a practice to see your scores and progress here.</Text>
        </View>
      </>
    );
  }

  const percents = records.map((r) => pctOf(r.score, r.total));           // newest first
  const totalRight = records.reduce((s, r) => s + r.score, 0);
  const totalShown = records.reduce((s, r) => s + r.total, 0);
  const avg = pctOf(totalRight, totalShown);
  const best = Math.max(...percents);
  const last = records.slice(0, 10).reverse();                              // oldest on the left, newest on the right

  // trend: the 3 newest practices against the 3 before them
  let trend: string | null = null;
  if (records.length >= 4) {
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const diff = mean(percents.slice(0, 3)) - mean(percents.slice(3, 6));
    trend = diff >= 5 ? 'Improving ⬆️' : diff <= -5 ? 'Dropping ⬇️' : 'Steady ➡️';
  }

  const levels = mergeTallies(records, 'byLevel');
  const levelCodes = [
    ...LEVEL_ORDER.filter((c) => levels[c]),
    ...Object.keys(levels).filter((c) => !LEVEL_ORDER.includes(c)),
  ];
  const subjects = mergeTallies(records, 'bySubject');
  const subjectCodes = Object.keys(subjects);

  // by topic / chapter: the weakest first, so the student sees where to work. Only if the question pack has topics.
  const topics = mergeTallies(records, 'byTopic');
  const topicNames = Object.keys(topics).sort(
    (a, b) => pctOf(topics[a].right, topics[a].shown) - pctOf(topics[b].right, topics[b].shown) || topics[b].shown - topics[a].shown
  );
  const topicsListed = showAllTopics ? topicNames : topicNames.slice(0, TOPICS_SHOWN);

  const listed = records.slice(0, showAll ? 30 : 5);

  return (
    <>
      <Text style={styles.sectionTitle}>My Progress</Text>
      <View style={styles.card}>
        <View style={styles.progSummary}>
          <View style={styles.progBox}><Text style={styles.progNum}>{records.length}</Text><Text style={styles.progCap}>Practices</Text></View>
          <View style={styles.progBox}><Text style={[styles.progNum, { color: colorFor(avg) }]}>{avg}%</Text><Text style={styles.progCap}>Average</Text></View>
          <View style={styles.progBox}><Text style={[styles.progNum, { color: colorFor(best) }]}>{best}%</Text><Text style={styles.progCap}>Best</Text></View>
        </View>
        {trend ? <Text style={styles.trendText}>Trend: {trend}</Text> : null}

        <Text style={styles.progLabel}>Last {last.length} practice{last.length === 1 ? '' : 's'} (score %)</Text>
        <View style={styles.trendRow}>
          {last.map((r) => {
            const p = pctOf(r.score, r.total);
            return (
              <View key={r.id} style={styles.trendCol}>
                <Text style={styles.trendPct}>{p}</Text>
                <View style={[styles.trendBar, { height: Math.max(4, p * 0.7), backgroundColor: colorFor(p) }]} />
              </View>
            );
          })}
        </View>
        <Text style={styles.progHint}>Oldest on the left, newest on the right</Text>

        <Text style={styles.progLabel}>By level</Text>
        {levelCodes.map((c) => <BarRow key={c} label={levelName(c)} right={levels[c].right} shown={levels[c].shown} />)}

        {subjectCodes.length > 1 ? (
          <>
            <Text style={styles.progLabel}>By subject</Text>
            {subjectCodes.map((c) => <BarRow key={c} label={subjectName(c)} right={subjects[c].right} shown={subjects[c].shown} />)}
          </>
        ) : null}

        {topicNames.length > 0 ? (
          <>
            <Text style={styles.progLabel}>By topic (weakest first)</Text>
            {topicsListed.map((c) => <BarRow key={c} wide label={c} right={topics[c].right} shown={topics[c].shown} />)}
            {topicNames.length > TOPICS_SHOWN ? (
              <TouchableOpacity onPress={() => setShowAllTopics((v) => !v)} style={styles.showMoreBtn}>
                <Text style={styles.showMoreText}>{showAllTopics ? 'Show fewer topics' : `Show all topics (${topicNames.length})`}</Text>
              </TouchableOpacity>
            ) : null}
          </>
        ) : null}

        <Text style={styles.progLabel}>Recent practices</Text>
        {listed.map((r) => {
          const p = pctOf(r.score, r.total);
          return (
            <View key={r.id} style={styles.recentRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.recentTitle}>{modeName(r.mode)} · {r.levelLabel}</Text>
                <Text style={styles.recentSub}>
                  {dateText(r.at)}{r.path && r.path.length > 0 ? `  ·  Levels: ${r.path.join(' → ')}` : ''}
                </Text>
              </View>
              <View style={[styles.recentPill, { backgroundColor: colorFor(p) }]}>
                <Text style={styles.recentPillText}>{r.score}/{r.total}</Text>
              </View>
            </View>
          );
        })}
        {records.length > 5 ? (
          <TouchableOpacity onPress={() => setShowAll((v) => !v)} style={styles.showMoreBtn}>
            <Text style={styles.showMoreText}>{showAll ? 'Show fewer' : `Show more (${Math.min(records.length, 30)})`}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </>
  );
}

// ---- School: shows the school, and adds / changes it with the school's join code ----
const normalizeCode = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
const formatCode = (n: string) => (n.length > 4 ? `${n.slice(0, 4)}-${n.slice(4)}` : n);

function SchoolCard({ schoolName, hasSchool }: { schoolName: string | null; hasSchool: boolean }) {
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState('');                 // normalized: 8 letters/digits
  const [newName, setNewName] = useState('');           // the school this code belongs to (after the check)
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef('');

  function close() {
    setEditing(false);
    setCode('');
    setNewName('');
    setError('');
    setChecking(false);
    latest.current = '';
  }

  async function check(c: string) {
    setChecking(true);
    setError('');
    setNewName('');
    try {
      const res = await authApi.checkSchoolCode(c);
      if (latest.current === c) setNewName(res.school_name);
    } catch (err: any) {
      // 400 = not a valid code, 429 = too many wrong codes
      if (latest.current === c) setError(err?.message ?? 'Could not check the code');
    } finally {
      if (latest.current === c) setChecking(false);
    }
  }

  function onChange(t: string) {
    const n = normalizeCode(t).slice(0, 8);
    latest.current = n;
    setCode(n);
    setNewName('');
    setError('');
    setChecking(false);
    if (n.length === 8) void check(n);
  }

  async function save() {
    setError('');
    if (code.length !== 8) {
      setError('The school code has 8 letters/digits, like K7M2-QX9P.');
      return;
    }
    setSaving(true);
    try {
      let name = newName;
      if (!name) name = (await authApi.checkSchoolCode(code)).school_name;
      const res = await profileApi.setSchool(code);
      await patchUser({ school_id: res.school_id, school_name: res.school_name ?? name });
      close();
      Alert.alert('Done', res.changed === false ? 'That is already your school.' : `Your school is now ${res.school_name ?? name}.`);
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.schoolCard}>
      <Text style={styles.schoolLabel}>Your school</Text>
      <Text style={styles.schoolName}>{hasSchool ? (schoolName ?? 'School') : 'No school yet'}</Text>
      {!editing ? (
        <>
          <Text style={styles.schoolNote}>
            {hasSchool ? 'You can move to another school with its school code.' : 'A school is optional. Add it to use the daily English quiz.'}
          </Text>
          <TouchableOpacity style={styles.schoolBtn} onPress={() => setEditing(true)}>
            <Text style={styles.schoolBtnText}>{hasSchool ? 'Change school' : 'Add school'}</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <Text style={styles.schoolNote}>Type the school code your school gave you.</Text>
          <TextInput
            style={styles.schoolCodeInput}
            value={formatCode(code)}
            onChangeText={onChange}
            placeholder="K7M2-QX9P"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={9}
          />
          {checking ? <Text style={styles.schoolHint}>Checking the code...</Text> : null}
          {newName ? <Text style={styles.schoolOk}>This code is for {newName}</Text> : null}
          {error ? <Text style={styles.schoolError}>{error}</Text> : null}
          <View style={styles.schoolRow}>
            <TouchableOpacity style={[styles.schoolBtn, styles.schoolBtnGhost]} onPress={close} disabled={saving}>
              <Text style={styles.schoolBtnGhostText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.schoolBtn, (saving || checking) && styles.schoolBtnOff]} onPress={save} disabled={saving || checking}>
              <Text style={styles.schoolBtnText}>{saving ? 'Saving...' : 'Save school'}</Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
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
  schoolNote: { fontSize: 12, color: '#64748b', marginTop: 4, marginBottom: 10 },
  schoolBtn: { backgroundColor: '#6366f1', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 18, alignSelf: 'flex-start' },
  schoolBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  schoolBtnOff: { backgroundColor: '#c7d2fe' },
  schoolBtnGhost: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#c7d2fe' },
  schoolBtnGhostText: { color: '#6366f1', fontWeight: '700', fontSize: 13 },
  schoolRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  schoolCodeInput: { borderWidth: 1.5, borderColor: '#c7d2fe', backgroundColor: '#fff', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, fontSize: 20, letterSpacing: 3, textAlign: 'center', fontWeight: '700', color: '#1e293b' },
  schoolHint: { fontSize: 12, color: '#94a3b8', marginTop: 6 },
  schoolOk: { fontSize: 13, color: '#15803d', fontWeight: '600', marginTop: 6 },
  schoolError: { fontSize: 12, color: '#dc2626', fontWeight: '600', marginTop: 6 },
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

  // My Progress
  progSummary: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  progBox: { flex: 1, alignItems: 'center' },
  progNum: { fontSize: 22, fontWeight: '800', color: '#1e293b' },
  progCap: { fontSize: 11, color: '#64748b', marginTop: 2 },
  trendText: { textAlign: 'center', fontSize: 13, fontWeight: '700', color: '#4338ca', marginTop: 6 },
  progLabel: { fontSize: 12, fontWeight: '800', color: '#64748b', marginTop: 18, marginBottom: 8 },
  progHint: { fontSize: 10, color: '#94a3b8', marginTop: 4 },
  trendRow: { flexDirection: 'row', alignItems: 'flex-end', height: 100, gap: 6 },
  trendCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  trendPct: { fontSize: 9, color: '#64748b', marginBottom: 2 },
  trendBar: { width: '70%', borderRadius: 4 },
  barRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 8 },
  barLabel: { width: 64, fontSize: 12, fontWeight: '600', color: '#334155' },
  barLabelWide: { width: 110 },
  barTrack: { flex: 1, height: 8, backgroundColor: '#e2e8f0', borderRadius: 4, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  barValue: { width: 36, textAlign: 'right', fontSize: 12, fontWeight: '800', color: '#1e293b' },
  barCount: { width: 40, textAlign: 'right', fontSize: 10, color: '#94a3b8' },
  recentRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9', gap: 10 },
  recentTitle: { fontSize: 13, fontWeight: '700', color: '#1e293b' },
  recentSub: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  recentPill: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  recentPillText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  showMoreBtn: { alignItems: 'center', paddingTop: 10 },
  showMoreText: { color: '#6366f1', fontSize: 13, fontWeight: '700' },
});