import { useRouter } from 'expo-router';
import { Check, ChevronLeft, Crown, Sparkles, Zap } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    SafeAreaView,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { billingApi } from '../lib/api';

type Kind = 'subscription' | 'one_time' | 'credits';

const TABS: { key: Kind; label: string }[] = [
  { key: 'subscription', label: 'Subscriptions' },
  { key: 'one_time', label: 'Exam passes' },
  { key: 'credits', label: 'Credits' },
];

function formatINR(paise: number) {
  return `₹${(paise / 100).toLocaleString('en-IN')}`;
}

export default function Pricing() {
  const router = useRouter();
  const [plans, setPlans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Kind>('subscription');

  useEffect(() => {
    billingApi
      .getPlans()
      .then((data: any[]) => setPlans((data ?? []).filter(p => p.active !== false)))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const filtered = plans.filter(p => p.kind === tab);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile' as any))}>
          <ChevronLeft size={24} color="#475569" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Upgrade</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.subtitle}>All prices in INR, GST inclusive.</Text>

        <View style={styles.tabRow}>
          {TABS.map(t => (
            <TouchableOpacity
              key={t.key}
              style={[styles.tabBtn, tab === t.key && styles.tabBtnActive]}
              onPress={() => setTab(t.key)}
            >
              <Text style={[styles.tabBtnText, tab === t.key && styles.tabBtnTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {loading ? (
          <ActivityIndicator color="#6366f1" style={{ marginTop: 30 }} />
        ) : filtered.length === 0 ? (
          <Text style={styles.emptyText}>No plans configured yet.</Text>
        ) : (
          filtered.map(p => {
            const Icon = p.kind === 'subscription' ? Crown : p.kind === 'credits' ? Zap : Sparkles;
            return (
              <View key={p.id} style={styles.card}>
                <View style={styles.cardHeaderRow}>
                  <View style={styles.iconBox}>
                    <Icon size={18} color="#fff" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.planName}>{p.name}</Text>
                    {p.description ? <Text style={styles.planDesc}>{p.description}</Text> : null}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.price}>{formatINR(p.amount_paise)}</Text>
                    {p.interval ? <Text style={styles.interval}>/ {p.interval}</Text> : null}
                  </View>
                </View>

                {(p.features ?? []).length > 0 && (
                  <View style={{ marginTop: 10, gap: 6 }}>
                    {p.features.map((f: string, i: number) => (
                      <View key={i} style={styles.featureRow}>
                        <Check size={14} color="#6366f1" />
                        <Text style={styles.featureText}>{f}</Text>
                      </View>
                    ))}
                  </View>
                )}

                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => Alert.alert('Coming soon', 'Payment integration is coming soon!')}
                >
                  <Text style={styles.actionBtnText}>{p.kind === 'subscription' ? 'Subscribe' : 'Buy'}</Text>
                </TouchableOpacity>
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e2e8f0',
  },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#1e293b' },
  content: { padding: 20, paddingBottom: 40 },
  subtitle: { fontSize: 13, color: '#64748b', marginBottom: 16 },
  tabRow: { flexDirection: 'row', gap: 8, marginBottom: 20 },
  tabBtn: { flex: 1, paddingVertical: 10, borderRadius: 16, backgroundColor: '#f1f5f9', alignItems: 'center' },
  tabBtnActive: { backgroundColor: '#6366f1' },
  tabBtnText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  tabBtnTextActive: { color: '#fff' },
  emptyText: { fontSize: 13, color: '#94a3b8', textAlign: 'center', marginTop: 30 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 14, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  iconBox: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#6366f1', alignItems: 'center', justifyContent: 'center' },
  planName: { fontSize: 15, fontWeight: '700', color: '#1e293b' },
  planDesc: { fontSize: 12, color: '#94a3b8', marginTop: 2 },
  price: { fontSize: 18, fontWeight: '800', color: '#1e293b' },
  interval: { fontSize: 11, color: '#94a3b8' },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  featureText: { fontSize: 13, color: '#334155' },
  actionBtn: { backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 14 },
  actionBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
});