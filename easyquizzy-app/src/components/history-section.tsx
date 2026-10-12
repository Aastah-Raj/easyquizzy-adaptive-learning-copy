// easyquizzy-app/src/components/history-section.tsx   (NEW FILE)
//
// "My history" block for the Profile screen. Lists the user's finished Practice tests and
// Daily GK sets. They are saved on the server, so they are still there after log out / log in.
// Tap one to open the question-by-question review.

import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { gkApi, quizApi } from '../lib/api';
import { ReviewList, type ReviewItem } from './review-list';

type Tab = 'practice' | 'gk';
type Row = { id: string; title: string; score: number | null; total: number | null; when: string | null };

function fmtDate(value: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  return isNaN(d.getTime()) ? '' : d.toDateString();
}

export function HistorySection({ isGuest = false }: { isGuest?: boolean }) {
  const [tab, setTab] = useState<Tab>('practice');
  const [rows, setRows] = useState<Record<Tab, Row[] | null>>({ practice: null, gk: null });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, ReviewItem[]>>({});
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    if (rows[tab] !== null) return;
    setLoadError(null);
    const load =
      tab === 'practice'
        ? quizApi.history().then((d: any): Row[] =>
            (d?.attempts ?? []).map((a: any) => ({
              id: a.id, title: a.topic || 'Practice test', score: a.score, total: a.total, when: a.submitted_at,
            })))
        : gkApi.history().then((d: any): Row[] =>
            (d ?? []).map((s: any) => ({
              id: s.set_id, title: 'Daily GK', score: s.score, total: s.total, when: s.set_date || s.completed_at,
            })));
    load
      .then((list) => setRows((r) => ({ ...r, [tab]: list })))
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : 'Could not load history'));
  }, [tab, rows]);

  async function toggle(row: Row) {
    const key = `${tab}:${row.id}`;
    if (openKey === key) { setOpenKey(null); return; }
    setOpenKey(key);
    setDetailError(null);
    if (details[key]) return;
    setLoadingKey(key);
    try {
      const data: any = tab === 'practice' ? await quizApi.attempt(row.id) : await gkApi.set(row.id);
      setDetails((d) => ({ ...d, [key]: (data?.review ?? []) as ReviewItem[] }));
    } catch (e: unknown) {
      setDetailError(e instanceof Error ? e.message : 'Could not load this test');
    } finally {
      setLoadingKey(null);
    }
  }

  const list = rows[tab];

  return (
    <View style={styles.wrap}>
      <Text style={styles.sectionTitle}>My history</Text>

      {isGuest && (
        <View style={styles.guestBox}>
          <Text style={styles.guestText}>
            You are using a guest account. This history is lost when you sign out - create an account to keep it.
          </Text>
        </View>
      )}

      <View style={styles.tabs}>
        {([['practice', 'Practice'], ['gk', 'Daily GK']] as [Tab, string][]).map(([key, label]) => (
          <TouchableOpacity
            key={key}
            style={[styles.tab, tab === key && styles.tabActive]}
            onPress={() => { setTab(key); setOpenKey(null); }}
          >
            <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loadError ? (
        <View style={styles.card}><Text style={styles.errorText}>{loadError}</Text></View>
      ) : list === null ? (
        <View style={styles.card}><ActivityIndicator color="#6366f1" /></View>
      ) : list.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.emptyText}>
            {tab === 'practice' ? 'No practice tests yet. Finish one and it will show up here.' : 'No Daily GK played yet.'}
          </Text>
        </View>
      ) : (
        list.map((row) => {
          const key = `${tab}:${row.id}`;
          const open = openKey === key;
          return (
            <View key={row.id} style={styles.item}>
              <TouchableOpacity style={styles.itemHead} onPress={() => toggle(row)}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle}>{row.title}</Text>
                  <Text style={styles.itemDate}>{fmtDate(row.when)}</Text>
                </View>
                {row.score !== null && row.total !== null && (
                  <Text style={styles.itemScore}>{row.score}/{row.total}</Text>
                )}
                {open ? <ChevronUp size={18} color="#94a3b8" /> : <ChevronDown size={18} color="#94a3b8" />}
              </TouchableOpacity>
              {open && (
                <View style={styles.itemBody}>
                  {loadingKey === key ? (
                    <ActivityIndicator color="#6366f1" />
                  ) : detailError && !details[key] ? (
                    <Text style={styles.errorText}>{detailError}</Text>
                  ) : (
                    <ReviewList items={details[key] ?? []} />
                  )}
                </View>
              )}
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 20 },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 10 },
  guestBox: { backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fcd34d', borderRadius: 12, padding: 12, marginBottom: 10 },
  guestText: { fontSize: 12, color: '#92400e', lineHeight: 18 },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  tab: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 7, backgroundColor: '#fff' },
  tabActive: { borderColor: '#6366f1', backgroundColor: '#6366f1' },
  tabText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  tabTextActive: { color: '#fff' },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, alignItems: 'center', shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  emptyText: { fontSize: 13, color: '#94a3b8', textAlign: 'center' },
  errorText: { fontSize: 13, color: '#ef4444', textAlign: 'center' },
  item: { backgroundColor: '#fff', borderRadius: 16, marginBottom: 8, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2, overflow: 'hidden' },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  itemTitle: { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  itemDate: { fontSize: 12, color: '#94a3b8', marginTop: 2 },
  itemScore: { fontSize: 15, fontWeight: '800', color: '#6366f1' },
  itemBody: { borderTopWidth: 1, borderTopColor: '#e2e8f0', padding: 12 },
});