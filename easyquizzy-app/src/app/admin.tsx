import { useRouter } from 'expo-router';
import { ChevronLeft, Pencil, Plus, Trash2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAuth } from '../hooks/useAuth';
import { adminApi } from '../lib/api';

type Tab = 'generate' | 'cohorts' | 'plans' | 'recommendations' | 'ads';

export default function AdminPanel() {
  const router = useRouter();
  const { isAdmin, loading } = useAuth();
  const [tab, setTab] = useState<Tab>('generate');

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#6366f1" />
      </View>
    );
  }

  if (!isAdmin) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          <Text style={styles.notAdminText}>You don't have access to this page.</Text>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.replace('/(tabs)/profile' as any)}>
            <Text style={styles.backBtnText}>Back to Profile</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile' as any))}>
          <ChevronLeft size={24} color="#475569" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Admin Panel</Text>
        <View style={{ width: 24 }} />
      </View>

      <View style={styles.tabRow}>
        <TabButton label="Generate" active={tab === 'generate'} onPress={() => setTab('generate')} />
        <TabButton label="Cohorts" active={tab === 'cohorts'} onPress={() => setTab('cohorts')} />
        <TabButton label="Plans" active={tab === 'plans'} onPress={() => setTab('plans')} />
        <TabButton label="Recs" active={tab === 'recommendations'} onPress={() => setTab('recommendations')} />
        <TabButton label="Ads" active={tab === 'ads'} onPress={() => setTab('ads')} />
      </View>

      {tab === 'generate' && <GenerateTab />}
      {tab === 'cohorts' && <CohortsTab />}
      {tab === 'plans' && <PlansTab />}
      {tab === 'recommendations' && <RecommendationsTab />}
      {tab === 'ads' && <AdsTab />}
    </SafeAreaView>
  );
}

function TabButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.tabBtn, active && styles.tabBtnActive]} onPress={onPress}>
      <Text style={[styles.tabBtnText, active && styles.tabBtnTextActive]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

// ═══════════════════════════════════════════════════════════
// TAB 1: AI Question Generation
// ═══════════════════════════════════════════════════════════
const BLOOM_LEVELS = ['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'];

function GenerateTab() {
  const [examType, setExamType] = useState('general');
  const [topic, setTopic] = useState('math');
  const [difficulty, setDifficulty] = useState('3');
  const [count, setCount] = useState('5');
  const [bloom, setBloom] = useState('understand');
  const [insert, setInsert] = useState(true);
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);

  const [gkCount, setGkCount] = useState('5');
  const [gkBusy, setGkBusy] = useState(false);

  const loadJobs = () => {
    setLoadingJobs(true);
    adminApi.getJobs().then(setJobs).catch(() => {}).finally(() => setLoadingJobs(false));
  };

  useEffect(() => {
    loadJobs();
  }, []);

  async function generate() {
    setBusy(true);
    setLastResult(null);
    try {
      const res = await adminApi.generateQuestions({
        exam_type: examType,
        topic,
        difficulty: Number(difficulty),
        count: Number(count),
        bloom_level: bloom,
        insert,
      });
      setLastResult(res);
      Alert.alert(
        res.cache_hit ? 'Cache hit' : 'Generated',
        `${res.count} questions, ${res.inserted} inserted.`
      );
      loadJobs();
    } catch (err: any) {
      Alert.alert('Error', err.message);
    } finally {
      setBusy(false);
    }
  }

  async function generateGk() {
    setGkBusy(true);
    try {
      const res = await adminApi.generateGk(Number(gkCount));
      Alert.alert('GK Generated', `${res.count} questions created for today.`);
    } catch (err: any) {
      Alert.alert('Error', err.message);
    } finally {
      setGkBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.tabContent}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Generate MCQs</Text>

        <Text style={styles.label}>Exam type</Text>
        <TextInput style={styles.input} value={examType} onChangeText={setExamType} />

        <Text style={styles.label}>Topic</Text>
        <TextInput style={styles.input} value={topic} onChangeText={setTopic} placeholder="e.g. math" />

        <Text style={styles.label}>Difficulty (1-5)</Text>
        <TextInput style={styles.input} value={difficulty} onChangeText={setDifficulty} keyboardType="numeric" />

        <Text style={styles.label}>Count (1-20)</Text>
        <TextInput style={styles.input} value={count} onChangeText={setCount} keyboardType="numeric" />

        <Text style={styles.label}>Bloom level</Text>
        <View style={styles.pillRow}>
          {BLOOM_LEVELS.map(b => (
            <TouchableOpacity key={b} style={[styles.pill, bloom === b && styles.pillActive]} onPress={() => setBloom(b)}>
              <Text style={[styles.pillText, bloom === b && styles.pillTextActive]}>{b}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.switchRow}>
          <Text style={styles.label}>Insert into question bank</Text>
          <Switch value={insert} onValueChange={setInsert} trackColor={{ true: '#6366f1' }} />
        </View>

        <TouchableOpacity style={[styles.primaryBtn, busy && styles.btnDisabled]} disabled={busy} onPress={generate}>
          <Text style={styles.primaryBtnText}>{busy ? 'Generating...' : 'Generate MCQs'}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Generate Daily GK</Text>
        <Text style={styles.cardSub}>Create today's current affairs questions using AI.</Text>
        <Text style={styles.label}>Count (3-10)</Text>
        <TextInput style={styles.input} value={gkCount} onChangeText={setGkCount} keyboardType="numeric" />
        <TouchableOpacity style={[styles.secondaryBtn, gkBusy && styles.btnDisabled]} disabled={gkBusy} onPress={generateGk}>
          <Text style={styles.secondaryBtnText}>{gkBusy ? 'Generating...' : "Generate Today's GK"}</Text>
        </TouchableOpacity>
      </View>

      {lastResult && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{lastResult.cache_hit ? 'Cache hit (no AI cost)' : 'Fresh generation'}</Text>
          <Text style={styles.cardSub}>{lastResult.count} produced · {lastResult.inserted} inserted</Text>
        </View>
      )}

      <Text style={styles.sectionTitle}>Recent Jobs</Text>
      {loadingJobs ? (
        <ActivityIndicator color="#6366f1" style={{ marginTop: 10 }} />
      ) : jobs.length === 0 ? (
        <Text style={styles.emptyText}>No jobs yet.</Text>
      ) : (
        jobs.map(job => (
          <View key={job.id} style={styles.listItem}>
            <Text style={styles.listItemTitle}>
              {job.params?.topic ?? '—'} · diff {job.params?.difficulty ?? '—'} · ×{job.params?.count ?? '—'}
            </Text>
            <Text style={styles.listItemSub}>
              {job.cache_hit ? 'cached' : 'fresh'} · +{job.inserted_count} · {job.created_at}
            </Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

// ═══════════════════════════════════════════════════════════
// TAB 2: Cohort Dashboard
// ═══════════════════════════════════════════════════════════
function CohortsTab() {
  const [kpi, setKpi] = useState<any>(null);
  const [cohorts, setCohorts] = useState<any[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    Promise.all([adminApi.getKpi(), adminApi.getCohortMetrics()])
      .then(([kpiRes, cohortsRes]) => {
        setKpi(kpiRes);
        setCohorts(cohortsRes);
      })
      .catch(() => {})
      .finally(() => setLoadingData(false));
  }, []);

  if (loadingData) return <ActivityIndicator color="#6366f1" style={{ marginTop: 20 }} />;

  return (
    <ScrollView contentContainerStyle={styles.tabContent}>
      <View style={styles.kpiRow}>
        <KpiCard label="Total Users" value={kpi?.total_users ?? 0} />
        <KpiCard label="Questions" value={kpi?.total_questions ?? 0} />
      </View>
      <View style={styles.kpiRow}>
        <KpiCard label="Attempts" value={kpi?.total_attempts ?? 0} />
        <KpiCard label="Avg Accuracy" value={`${kpi?.avg_accuracy ?? 0}%`} />
      </View>

      <Text style={styles.sectionTitle}>Cohorts</Text>
      {cohorts.length === 0 ? (
        <Text style={styles.emptyText}>No cohort data yet.</Text>
      ) : (
        cohorts.map((c, i) => (
          <View key={i} style={styles.listItem}>
            <Text style={styles.listItemTitle}>{c.label}</Text>
            <Text style={styles.listItemSub}>
              {c.users} users · avg XP {c.avg_xp} · accuracy {c.completion_rate}%
            </Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

function KpiCard({ label, value }: { label: string; value: string | number }) {
  return (
    <View style={styles.kpiCard}>
      <Text style={styles.kpiValue}>{value}</Text>
      <Text style={styles.kpiLabel}>{label}</Text>
    </View>
  );
}

// ═══════════════════════════════════════════════════════════
// TAB 3: Billing Plans
// ═══════════════════════════════════════════════════════════
const EMPTY_PLAN = {
  code: '', name: '', description: '', kind: 'one_time', amount_paise: 9900,
  currency: 'INR', interval: null as string | null, interval_count: 1,
  entitlements: {}, features: [] as string[], active: true, sort_order: 100,
};

function PlansTab() {
  const [plans, setPlans] = useState<any[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [editing, setEditing] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoadingPlans(true);
    adminApi.getBillingPlans().then(setPlans).catch(() => {}).finally(() => setLoadingPlans(false));
  };

  useEffect(() => {
    load();
  }, []);

  async function save() {
    if (!editing) return;
    setBusy(true);
    try {
      if (editing.id) {
        await adminApi.updateBillingPlan(editing.id, editing);
      } else {
        await adminApi.createBillingPlan(editing);
      }
      setEditing(null);
      load();
    } catch (err: any) {
      Alert.alert('Error', err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    Alert.alert('Delete plan?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await adminApi.deleteBillingPlan(id);
            load();
          } catch (err: any) {
            Alert.alert('Error', err.message);
          }
        },
      },
    ]);
  }

  if (loadingPlans) return <ActivityIndicator color="#6366f1" style={{ marginTop: 20 }} />;

  return (
    <ScrollView contentContainerStyle={styles.tabContent}>
      <TouchableOpacity style={styles.primaryBtn} onPress={() => setEditing({ ...EMPTY_PLAN })}>
        <Text style={styles.primaryBtnText}>+ New Plan</Text>
      </TouchableOpacity>

      {editing && (
        <View style={[styles.card, { marginTop: 16 }]}>
          <Text style={styles.cardTitle}>{editing.id ? 'Edit Plan' : 'New Plan'}</Text>

          <Text style={styles.label}>Code</Text>
          <TextInput style={styles.input} value={editing.code} onChangeText={v => setEditing({ ...editing, code: v })} />

          <Text style={styles.label}>Name</Text>
          <TextInput style={styles.input} value={editing.name} onChangeText={v => setEditing({ ...editing, name: v })} />

          <Text style={styles.label}>Kind</Text>
          <View style={styles.pillRow}>
            {['one_time', 'subscription', 'credits'].map(k => (
              <TouchableOpacity key={k} style={[styles.pill, editing.kind === k && styles.pillActive]} onPress={() => setEditing({ ...editing, kind: k })}>
                <Text style={[styles.pillText, editing.kind === k && styles.pillTextActive]}>{k}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>Price (₹)</Text>
          <TextInput
            style={styles.input}
            keyboardType="numeric"
            value={String(editing.amount_paise / 100)}
            onChangeText={v => setEditing({ ...editing, amount_paise: Math.round(Number(v || '0') * 100) })}
          />

          <Text style={styles.label}>Description</Text>
          <TextInput style={[styles.input, { height: 70 }]} multiline value={editing.description ?? ''} onChangeText={v => setEditing({ ...editing, description: v })} />

          <Text style={styles.label}>Features (comma separated)</Text>
          <TextInput
            style={styles.input}
            value={(editing.features ?? []).join(', ')}
            onChangeText={v => setEditing({ ...editing, features: v.split(',').map((s: string) => s.trim()).filter(Boolean) })}
          />

          <View style={styles.switchRow}>
            <Text style={styles.label}>Active</Text>
            <Switch value={editing.active} onValueChange={v => setEditing({ ...editing, active: v })} trackColor={{ true: '#6366f1' }} />
          </View>

          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <TouchableOpacity style={[styles.primaryBtn, { flex: 1 }, busy && styles.btnDisabled]} disabled={busy} onPress={save}>
              <Text style={styles.primaryBtnText}>{busy ? 'Saving...' : 'Save'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.secondaryBtn, { flex: 1 }]} onPress={() => setEditing(null)}>
              <Text style={styles.secondaryBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <Text style={styles.sectionTitle}>Existing Plans</Text>
      {plans.length === 0 ? (
        <Text style={styles.emptyText}>No billing plans yet.</Text>
      ) : (
        plans.map(plan => (
          <View key={plan.id} style={styles.listItem}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={styles.listItemTitle}>{plan.name} · {plan.code}</Text>
              <Text style={[styles.badge, plan.active ? styles.badgeActive : styles.badgeInactive]}>
                {plan.active ? 'Active' : 'Inactive'}
              </Text>
            </View>
            <Text style={styles.listItemSub}>
              {plan.kind} · ₹{(plan.amount_paise / 100).toFixed(0)}{plan.interval ? ` / ${plan.interval}` : ''}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <TouchableOpacity style={styles.iconBtn} onPress={() => setEditing(plan)}>
                <Pencil size={14} color="#475569" />
                <Text style={styles.iconBtnText}>Edit</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.iconBtn} onPress={() => remove(plan.id)}>
                <Trash2 size={14} color="#ef4444" />
                <Text style={[styles.iconBtnText, { color: '#ef4444' }]}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

// ═══════════════════════════════════════════════════════════
// TAB 4: Recommendations (Affiliate Products)
// ═══════════════════════════════════════════════════════════
const EMPTY_PRODUCT = {
  kind: 'book', title: '', description: '', image_url: '', target_url: '',
  vendor: '', price_cents: null as number | null, currency: 'INR',
  target_tiers: ['free'], target_cohorts: [] as string[], target_topics: [] as string[],
  min_accuracy: 0, max_accuracy: 1, priority: 10, active: true,
};

function RecommendationsTab() {
  const [products, setProducts] = useState<any[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [draft, setDraft] = useState({ ...EMPTY_PRODUCT });
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoadingProducts(true);
    adminApi.getAffiliateProducts().then(setProducts).catch(() => {}).finally(() => setLoadingProducts(false));
  };

  useEffect(() => {
    load();
  }, []);

  async function create() {
    if (!draft.title || !draft.target_url) {
      Alert.alert('Missing info', 'Title and Target URL are required.');
      return;
    }
    setSaving(true);
    try {
      await adminApi.createAffiliateProduct(draft);
      setDraft({ ...EMPTY_PRODUCT });
      load();
    } catch (err: any) {
      Alert.alert('Error', err.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(product: any) {
    try {
      await adminApi.updateAffiliateProduct(product.id, { active: !product.active });
      setProducts(prev => prev.map(p => (p.id === product.id ? { ...p, active: !p.active } : p)));
    } catch (err: any) {
      Alert.alert('Error', err.message);
    }
  }

  function remove(id: string) {
    Alert.alert('Delete recommendation?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await adminApi.deleteAffiliateProduct(id);
            load();
          } catch (err: any) {
            Alert.alert('Error', err.message);
          }
        },
      },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={styles.tabContent}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Add New</Text>

        <Text style={styles.label}>Kind</Text>
        <View style={styles.pillRow}>
          {['ad', 'book', 'course', 'affiliate'].map(k => (
            <TouchableOpacity key={k} style={[styles.pill, draft.kind === k && styles.pillActive]} onPress={() => setDraft({ ...draft, kind: k })}>
              <Text style={[styles.pillText, draft.kind === k && styles.pillTextActive]}>{k}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.label}>Title</Text>
        <TextInput style={styles.input} value={draft.title} onChangeText={v => setDraft({ ...draft, title: v })} />

        <Text style={styles.label}>Vendor</Text>
        <TextInput style={styles.input} value={draft.vendor} onChangeText={v => setDraft({ ...draft, vendor: v })} />

        <Text style={styles.label}>Description</Text>
        <TextInput style={[styles.input, { height: 60 }]} multiline value={draft.description} onChangeText={v => setDraft({ ...draft, description: v })} />

        <Text style={styles.label}>Target URL</Text>
        <TextInput style={styles.input} value={draft.target_url} onChangeText={v => setDraft({ ...draft, target_url: v })} placeholder="https://... or /app/pricing" />

        <Text style={styles.label}>Tiers (comma separated)</Text>
        <TextInput
          style={styles.input}
          value={draft.target_tiers.join(', ')}
          onChangeText={v => setDraft({ ...draft, target_tiers: v.split(',').map(s => s.trim()).filter(Boolean) })}
        />

        <Text style={styles.label}>Cohorts (comma separated)</Text>
        <TextInput
          style={styles.input}
          value={draft.target_cohorts.join(', ')}
          onChangeText={v => setDraft({ ...draft, target_cohorts: v.split(',').map(s => s.trim()).filter(Boolean) })}
          placeholder="high_performer, struggling..."
        />

        <Text style={styles.label}>Priority</Text>
        <TextInput
          style={styles.input}
          keyboardType="numeric"
          value={String(draft.priority)}
          onChangeText={v => setDraft({ ...draft, priority: Number(v || '0') })}
        />

        <TouchableOpacity style={[styles.primaryBtn, saving && styles.btnDisabled]} disabled={saving} onPress={create}>
          <Plus size={16} color="#fff" />
          <Text style={styles.primaryBtnText}>{saving ? 'Adding...' : 'Add Recommendation'}</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.sectionTitle}>Existing ({products.length})</Text>
      {loadingProducts ? (
        <ActivityIndicator color="#6366f1" style={{ marginTop: 10 }} />
      ) : products.length === 0 ? (
        <Text style={styles.emptyText}>No recommendations yet.</Text>
      ) : (
        products.map(p => (
          <View key={p.id} style={styles.listItem}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={styles.listItemTitle}>{p.title}</Text>
              <Text style={[styles.badge, p.active ? styles.badgeActive : styles.badgeInactive]}>
                {p.active ? 'Active' : 'Inactive'}
              </Text>
            </View>
            <Text style={styles.listItemSub}>
              {p.kind} · {p.vendor || '—'} · priority {p.priority}
            </Text>
            <Text style={styles.listItemSub}>
              tiers: {(p.target_tiers ?? []).join(', ') || '—'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <TouchableOpacity style={styles.smallBtn} onPress={() => toggleActive(p)}>
                <Text style={styles.smallBtnText}>{p.active ? 'Deactivate' : 'Activate'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.iconBtn} onPress={() => remove(p.id)}>
                <Trash2 size={14} color="#ef4444" />
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

// ═══════════════════════════════════════════════════════════
// TAB 5: Ads & Affiliates
// ═══════════════════════════════════════════════════════════
const TIERS = ['free', 'premium', 'pro'];
const TIER_LABEL: Record<string, string> = { free: 'Free (base)', premium: 'Premium', pro: 'Pro' };

function AdsTab() {
  const [rows, setRows] = useState<any[]>([]);
  const [loadingRows, setLoadingRows] = useState(true);
  const [savingTier, setSavingTier] = useState<string | null>(null);

  const load = () => {
    setLoadingRows(true);
    adminApi
      .getAdsSettings()
      .then((data: any[]) => {
        const byTier = new Map(data.map(r => [r.tier, r]));
        setRows(TIERS.map(t => byTier.get(t) ?? { tier: t, ads_enabled: false, affiliates_enabled: false }));
      })
      .catch(() => {})
      .finally(() => setLoadingRows(false));
  };

  useEffect(() => {
    load();
  }, []);

  async function toggle(tier: string, field: 'ads_enabled' | 'affiliates_enabled', value: boolean) {
    setSavingTier(tier);
    const current = rows.find(r => r.tier === tier);
    const ads_enabled = field === 'ads_enabled' ? value : current?.ads_enabled ?? false;
    const affiliates_enabled = field === 'affiliates_enabled' ? value : current?.affiliates_enabled ?? false;

    setRows(prev => prev.map(r => (r.tier === tier ? { ...r, [field]: value } : r)));
    try {
      await adminApi.updateAdsSettings(tier, ads_enabled, affiliates_enabled);
    } catch (err: any) {
      Alert.alert('Error', err.message);
      load();
    } finally {
      setSavingTier(null);
    }
  }

  if (loadingRows) return <ActivityIndicator color="#6366f1" style={{ marginTop: 20 }} />;

  return (
    <ScrollView contentContainerStyle={styles.tabContent}>
      {rows.map(r => (
        <View key={r.tier} style={styles.card}>
          <Text style={styles.cardTitle}>{TIER_LABEL[r.tier] ?? r.tier}</Text>
          <Text style={styles.cardSub}>Applies to all users on the {r.tier} tier.</Text>

          <View style={styles.switchRow}>
            <View>
              <Text style={styles.label}>Show ads</Text>
              <Text style={styles.cardSub}>Home feed sponsored banner</Text>
            </View>
            <Switch
              value={r.ads_enabled}
              onValueChange={v => toggle(r.tier, 'ads_enabled', v)}
              trackColor={{ true: '#6366f1' }}
              disabled={savingTier === r.tier}
            />
          </View>

          <View style={styles.switchRow}>
            <View>
              <Text style={styles.label}>Show affiliate cards</Text>
              <Text style={styles.cardSub}>Recommendations on exam results</Text>
            </View>
            <Switch
              value={r.affiliates_enabled}
              onValueChange={v => toggle(r.tier, 'affiliates_enabled', v)}
              trackColor={{ true: '#6366f1' }}
              disabled={savingTier === r.tier}
            />
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  notAdminText: { fontSize: 15, color: '#64748b', marginBottom: 16 },
  backBtn: { backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 20 },
  backBtnText: { color: '#fff', fontWeight: '700' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#1e293b' },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: '#f1f5f9',
    marginHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: '#6366f1' },
  tabBtnText: { fontSize: 11, fontWeight: '600', color: '#475569' },
  tabBtnTextActive: { color: '#fff' },
  tabContent: { padding: 20, paddingBottom: 40 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 16, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#1e293b', marginBottom: 4 },
  cardSub: { fontSize: 12, color: '#94a3b8', marginBottom: 8 },
  label: { fontSize: 13, fontWeight: '600', color: '#64748b', marginBottom: 6, marginTop: 10 },
  input: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 10, padding: 12, fontSize: 15, color: '#1e293b' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  pill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#f1f5f9' },
  pillActive: { backgroundColor: '#6366f1' },
  pillText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  pillTextActive: { color: '#fff' },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 },
  primaryBtn: { flexDirection: 'row', gap: 6, backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 14, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  secondaryBtn: { backgroundColor: '#f1f5f9', borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 12 },
  secondaryBtnText: { color: '#475569', fontWeight: '700', fontSize: 15 },
  btnDisabled: { opacity: 0.6 },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 10, marginTop: 4 },
  emptyText: { fontSize: 13, color: '#94a3b8' },
  listItem: { backgroundColor: '#fff', borderRadius: 14, padding: 14, marginBottom: 8, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  listItemTitle: { fontSize: 14, fontWeight: '700', color: '#1e293b', flexShrink: 1 },
  listItemSub: { fontSize: 12, color: '#94a3b8', marginTop: 4 },
  kpiRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  kpiCard: { flex: 1, backgroundColor: '#fff', borderRadius: 14, padding: 14, alignItems: 'center', shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  kpiValue: { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  kpiLabel: { fontSize: 11, color: '#64748b', marginTop: 2 },
  badge: { fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  badgeActive: { backgroundColor: '#d1fae5', color: '#10b981' },
  badgeInactive: { backgroundColor: '#f1f5f9', color: '#94a3b8' },
  smallBtn: { backgroundColor: '#f1f5f9', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  smallBtnText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  iconBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#f1f5f9', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  iconBtnText: { fontSize: 12, fontWeight: '600', color: '#475569' },
});