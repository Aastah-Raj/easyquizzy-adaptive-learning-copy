import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAuth } from '../hooks/useAuth';
import { loadPractice, PracticeRecord, Tally } from '../lib/progress';

// ALL reports in one place: every quiz/practice the student has taken (quick, adaptive, mock exam),
// newest first, plus a "where to focus" box built from the weakest topics across all of them.
// Tap a row to see that practice's questions, answers and explanations again (-> /practice/[id]).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PAGE = 20;
const FOCUS_SHOWN = 5;

const dateText = (ms: number) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const modeName = (mode: string) => (mode === 'adaptive' ? 'Adaptive' : mode === 'exam' ? 'Mock exam' : 'Quick practice');
const pctOf = (right: number, shown: number) => (shown > 0 ? Math.round((right / shown) * 100) : 0);
const colorFor = (p: number) => (p >= 70 ? '#10b981' : p >= 40 ? '#f59e0b' : '#ef4444');

function mergeTallies(records: PracticeRecord[], key: 'byTopic' | 'bySubject'): Record<string, Tally> {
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

export default function ReportsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [records, setRecords] = useState<PracticeRecord[] | null>(null);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let alive = true;
    loadPractice(String(user?.id ?? 'guest')).then((r) => { if (alive) setRecords(r); });
    return () => { alive = false; };
  }, [user?.id]);

  if (records === null) {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#6366f1" />
      </SafeAreaView>
    );
  }

  // Weakest topics first (falls back to subjects if this question pack has no topics).
  const topics = mergeTallies(records, 'byTopic');
  let focusEntries = Object.entries(topics);
  if (focusEntries.length === 0) focusEntries = Object.entries(mergeTallies(records, 'bySubject'));
  focusEntries = focusEntries
    .filter(([, t]) => t.shown >= 3)          // ignore a topic seen only once or twice: too little to judge
    .sort((a, b) => pctOf(a[1].right, a[1].shown) - pctOf(b[1].right, b[1].shown))
    .slice(0, FOCUS_SHOWN);

  const listed = records.slice(0, shown);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Reports</Text>
        <Text style={styles.subtitle}>Every quiz and practice you've taken, with a detailed report for each</Text>

        {records.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.empty}>Finish a practice to see your reports here.</Text>
          </View>
        ) : (
          <>
            {focusEntries.length > 0 ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Areas to improve</Text>
                <Text style={styles.focusHint}>Weakest first, across everything you've taken</Text>
                {focusEntries.map(([name, t]) => {
                  const p = pctOf(t.right, t.shown);
                  return (
                    <View key={name} style={styles.focusRow}>
                      <Text style={styles.focusName} numberOfLines={1}>{name}</Text>
                      <View style={styles.focusTrack}>
                        <View style={[styles.focusFill, { width: `${Math.max(p, 2)}%`, backgroundColor: colorFor(p) }]} />
                      </View>
                      <Text style={[styles.focusPct, { color: colorFor(p) }]}>{p}%</Text>
                      <Text style={styles.focusCount}>{t.right}/{t.shown}</Text>
                    </View>
                  );
                })}
              </View>
            ) : null}

            <Text style={styles.sectionTitle}>All reports ({records.length})</Text>
            {listed.map((r) => {
              const p = pctOf(r.score, r.total);
              const reviewable = !!r.review?.length;
              return (
                <TouchableOpacity
                  key={r.id}
                  style={styles.row}
                  disabled={!reviewable}
                  onPress={() => router.push(`/practice/${r.id}` as any)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{modeName(r.mode)} · {r.levelLabel}</Text>
                    <Text style={styles.rowSub}>
                      {dateText(r.at)}{!reviewable ? '  ·  No detail saved for this one' : ''}
                    </Text>
                  </View>
                  <View style={[styles.pill, { backgroundColor: colorFor(p) }]}>
                    <Text style={styles.pillText}>{r.score}/{r.total}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}

            {shown < records.length ? (
              <TouchableOpacity style={styles.moreBtn} onPress={() => setShown((s) => s + PAGE)}>
                <Text style={styles.link}>Show more ({records.length - shown} left)</Text>
              </TouchableOpacity>
            ) : null}
          </>
        )}

        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.link}>Back</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  center: { alignItems: 'center', justifyContent: 'center' },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b' },
  subtitle: { fontSize: 13, color: '#64748b', marginTop: 4, marginBottom: 18 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 20, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  empty: { fontSize: 13, color: '#94a3b8', textAlign: 'center' },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#1e293b', marginBottom: 2 },
  focusHint: { fontSize: 11, color: '#94a3b8', marginBottom: 12 },
  focusRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, gap: 8 },
  focusName: { width: 100, fontSize: 12, fontWeight: '600', color: '#334155' },
  focusTrack: { flex: 1, height: 8, backgroundColor: '#e2e8f0', borderRadius: 4, overflow: 'hidden' },
  focusFill: { height: 8, borderRadius: 4 },
  focusPct: { width: 36, textAlign: 'right', fontSize: 12, fontWeight: '800' },
  focusCount: { width: 40, textAlign: 'right', fontSize: 10, color: '#94a3b8' },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 14, padding: 14, marginBottom: 10, gap: 12, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  rowTitle: { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  rowSub: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  pill: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  pillText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  moreBtn: { alignItems: 'center', paddingVertical: 12 },
  backBtn: { alignItems: 'center', marginTop: 10 },
  link: { color: '#6366f1', fontSize: 14, fontWeight: '600' },
});
