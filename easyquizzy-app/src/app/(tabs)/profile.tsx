import { useFocusEffect, useRouter } from 'expo-router';
import { ChevronRight, ClipboardList, Crown, Flame, History, LogOut, Settings as SettingsIcon, Trophy, Zap } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EmailCard, PhoneCard, SchoolCard } from '../../components/account-cards';
import { patchUser, useAuth } from '../../hooks/useAuth';
import { useStats } from '../../hooks/useStats';
import { profileApi } from '../../lib/api';
import { POINTS_NAME } from '../../lib/labels';
import { loadPractice, PracticeRecord, Tally } from '../../lib/progress';

// ---- Show / hide switches for the Profile screen ----------------------------------------------
// Nothing was deleted: the code is still here. To bring a part back, set its switch to true.
const SHOW_BADGES = false;     // the "Badges" box
const SHOW_MY_EXAMS = false;   // "My exams" (finished tests history)
const SHOW_MY_PROGRESS = true; // "My Progress": scores and trends of the practices, saved on this phone
const SHOW_STATS_IN_PROFILE = false;     // Coins / Streak / Level: they are shown on Home only (one place)
const SHOW_ACCOUNT_CARDS = false;        // school / email / phone cards: they are in Settings now
const SHOW_NAME_EDIT_IN_PROFILE = false; // the "Display name" box: it is in Settings now
const SHOW_EMAIL_IN_HEADER = false;      // the email under the heading (the heading is the NAME now)

export default function Profile() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const { stats, refresh } = useStats();   // Coins / streak / level: loaded once, shared with Home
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
    if (SHOW_STATS_IN_PROFILE) void refresh();
    if (SHOW_BADGES) profileApi.getBadges().then(setBadges).catch(() => {});
    if (user) setName(user.display_name ?? '');
  }, [user]);

  async function save() {
    setBusy(true);
    try {
      await profileApi.update(name);
      await patchUser({ display_name: name.trim().replace(/\s+/g, ' ') });   // the heading changes at once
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
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Fixed header (stays visible while the page scrolls): the heading is the student's NAME;
          the gear is the ONLY way into Settings (school, email, phone, display options), on the top-right corner. */}
      <View style={styles.headRow}>
        <Text style={styles.title} numberOfLines={1}>{user?.display_name?.trim() || 'Profile'}</Text>
        <TouchableOpacity
          style={styles.gearBtn}
          onPress={() => router.push('/settings' as any)}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Settings"
        >
          <SettingsIcon size={22} color="#4338ca" />
        </TouchableOpacity>
      </View>
      {SHOW_EMAIL_IN_HEADER ? <Text style={[styles.email, styles.headPad]}>{user?.email ?? ''}</Text> : null}

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {/* School, email and phone are in Settings now (switch above brings them back here) */}
        {SHOW_ACCOUNT_CARDS ? (
          <>
            <SchoolCard schoolName={user?.school_name ?? null} hasSchool={!!user?.school_id} />
            <EmailCard email={user?.email ?? ''} />
            <PhoneCard />
          </>
        ) : null}

        {SHOW_STATS_IN_PROFILE ? (
          <View style={styles.statsRow}>
            <StatCard icon={<Zap size={20} color="#6366f1" />} label={POINTS_NAME} value={stats?.xp ?? 0} />
            <StatCard icon={<Flame size={20} color="#f97316" />} label="Streak" value={stats?.current_streak ?? 0} />
            <StatCard icon={<Trophy size={20} color="#eab308" />} label="Level" value={stats?.level ?? 1} />
          </View>
        ) : null}

        {SHOW_NAME_EDIT_IN_PROFILE ? (
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Display name</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="Your name" placeholderTextColor="#cbd5e1"
          />
          <TouchableOpacity style={[styles.saveBtn, busy && styles.saveBtnDisabled]} disabled={busy} onPress={save}>
            <Text style={styles.saveBtnText}>{busy ? 'Saving...' : 'Save changes'}</Text>
          </TouchableOpacity>
        </View>
        ) : null}

        {/* ---- Activity: everything the student has taken, and how they're doing ---- */}
        <SectionHeader title="Activity" />
        <NavRow
          icon={<ClipboardList size={18} color="#6366f1" />}
          title="Reports"
          sub="Every quiz & practice, with areas to improve"
          onPress={() => router.push('/reports' as any)}
        />
        {SHOW_MY_EXAMS ? (
          <NavRow
            icon={<History size={18} color="#6366f1" />}
            title="My exams"
            sub="Finished school exams"
            onPress={() => router.push('/exams/history' as any)}
          />
        ) : null}

        {SHOW_MY_PROGRESS ? <MyProgress records={records} onOpenRecord={(recId) => router.push(`/practice/${recId}` as any)} /> : null}

        {SHOW_BADGES ? (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>Badges</Text>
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
        ) : null}

        {/* ---- More ---- */}
        <SectionHeader title="More" />
        <NavRow
          icon={<Crown size={18} color="#6366f1" />}
          title="Upgrade"
          sub="Unlock premium features"
          onPress={() => router.push('/pricing' as any)}
        />
        <NavRow
          icon={<LogOut size={18} color="#ef4444" />}
          title="Sign out"
          onPress={handleSignOut}
          danger
        />
      </ScrollView>
    </SafeAreaView>
  );
}

// ---- Small uppercase label above a stack of cards, grouping what belongs together (Account / Activity / More) ----
function SectionHeader({ title }: { title: string }) {
  return <Text style={styles.sectionHeader}>{title}</Text>;
}

// ---- One row of the kind used throughout: an icon badge, a title (+ optional subtitle), and a chevron.
// `danger` tints it red (Sign out) and drops the subtitle/chevron, matching how destructive rows read elsewhere. ----
function NavRow({ icon, title, sub, onPress, danger }: { icon: React.ReactNode; title: string; sub?: string; onPress: () => void; danger?: boolean }) {
  return (
    <TouchableOpacity style={[styles.navRow, danger && styles.navRowDanger]} onPress={onPress} activeOpacity={0.7}>
      <View style={[styles.navRowIcon, danger && styles.navRowIconDanger]}>{icon}</View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.navRowTitle, danger && styles.navRowTitleDanger]}>{title}</Text>
        {sub ? <Text style={styles.navRowSub}>{sub}</Text> : null}
      </View>
      {!danger ? <ChevronRight size={20} color="#94a3b8" /> : null}
    </TouchableOpacity>
  );
}

// ---- My Progress: past practice scores and trends (all read from the phone) ----
const LEVEL_ORDER = ['PRE_A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TOPICS_SHOWN = 6;   // "By topic" shows this many (the weakest first); the rest opens with "Show all topics"

const levelName = (code: string) => (code === 'PRE_A1' ? 'Pre-A1' : code);
const subjectName = (code: string) => code.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const modeName = (mode: string) => (mode === 'adaptive' ? 'Adaptive' : mode === 'exam' ? 'Full Test' : 'Quick');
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

function MyProgress({ records, onOpenRecord }: { records: PracticeRecord[]; onOpenRecord?: (id: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  const [showAllTopics, setShowAllTopics] = useState(false);

  if (records.length === 0) {
    return (
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>My Progress</Text>
        <Text style={styles.emptyText}>Finish a practice to see your scores and progress here.</Text>
      </View>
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
    <View style={styles.card}>
      <Text style={styles.sectionLabel}>My Progress</Text>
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
          <TouchableOpacity
            key={r.id}
            style={styles.recentRow}
            activeOpacity={0.7}
            onPress={() => onOpenRecord?.(String(r.id))}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.recentTitle}>{modeName(r.mode)} · {r.levelLabel}</Text>
              <Text style={styles.recentSub}>
                {dateText(r.at)}{r.path && r.path.length > 0 ? `  ·  Levels: ${r.path.join(' → ')}` : ''}
              </Text>
            </View>
            <View style={[styles.recentPill, { backgroundColor: colorFor(p) }]}>
              <Text style={styles.recentPillText}>{r.score}/{r.total}</Text>
            </View>
          </TouchableOpacity>
        );
      })}
      {records.length > 5 ? (
        <TouchableOpacity onPress={() => setShowAll((v) => !v)} style={styles.showMoreBtn}>
          <Text style={styles.showMoreText}>{showAll ? 'Show fewer' : `Show more (${Math.min(records.length, 30)})`}</Text>
        </TouchableOpacity>
      ) : null}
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
  content: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  headPad: { paddingHorizontal: 20 },
  title: { flex: 1, fontSize: 24, fontWeight: '800', color: '#1e293b' },
  email: { fontSize: 14, color: '#64748b', marginBottom: 8 },
  gearBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#eef2ff', alignItems: 'center', justifyContent: 'center' },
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
  fieldInput: { borderWidth: 1.5, borderColor: '#c7d2fe', backgroundColor: '#fff', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, fontSize: 15, color: '#1e293b' },
  cancelLink: { alignSelf: 'flex-start', marginTop: 10 },
  cancelLinkText: { color: '#6366f1', fontSize: 12, fontWeight: '600' },
  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 20 },
  statCard: { flex: 1, backgroundColor: '#fff', borderRadius: 16, padding: 14, alignItems: 'center', gap: 4, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  statValue: { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  statLabel: { fontSize: 11, color: '#64748b' },
  // Groups a stack of cards/rows under one plain-text label (Account / Activity / More)
  sectionHeader: { fontSize: 12, fontWeight: '800', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8, marginTop: 4 },
  // The small uppercase label that sits INSIDE a content card (My Progress, Badges, Display name)
  sectionLabel: { fontSize: 11, fontWeight: '800', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 },
  // One tappable row: icon badge + title/subtitle + chevron. `navRowDanger` variant for Sign out.
  navRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 16, padding: 14, marginBottom: 10, gap: 12, borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)' },
  navRowDanger: { marginTop: 10 },
  navRowIcon: { width: 36, height: 36, backgroundColor: '#eef2ff', borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  navRowIconDanger: { backgroundColor: '#fee2e2' },
  navRowTitle: { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  navRowTitleDanger: { color: '#ef4444' },
  navRowSub: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 20, borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)' },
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