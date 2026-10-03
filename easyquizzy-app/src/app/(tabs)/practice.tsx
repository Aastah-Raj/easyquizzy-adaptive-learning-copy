import { useRouter } from 'expo-router';
import { BookOpen, Sparkles, Zap } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { getToken, quizApi } from '../../lib/api';

const TOPICS = ['Math', 'English', 'GK', 'History', 'Science', 'Reasoning', 'Computer Science'];
const PRESETS = [
  { key: 'quick', title: 'Quick 10', desc: '10 questions · 5 min', n: 10, secs: 300 },
  { key: 'adaptive', title: 'Adaptive 20', desc: '20 questions · 12 min', n: 20, secs: 720 },
  { key: 'exam', title: 'Mock exam 30', desc: '30 questions · 25 min', n: 30, secs: 1500 },
];

export default function Practice() {
  const router = useRouter();
  const [topic, setTopic] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function start(preset: typeof PRESETS[number]) {
    setBusy(preset.key);
    try {
      const token = await getToken();
      if (!token) {
        Alert.alert('Session expired', 'Please sign in again.');
        router.replace('/auth' as any);
        return;
      }
      const data = await quizApi.start('general', topic, preset.n, preset.secs);
      if (!data?.attempt?.id) throw new Error('Could not start exam');
      router.replace(`/exam/${data.attempt.id}?data=${encodeURIComponent(JSON.stringify(data))}` as any);
    } catch (err: any) {
      Alert.alert('Error', err.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Practice</Text>
        <Text style={styles.subtitle}>Adaptive engine picks questions tuned to your level.</Text>

        <Text style={styles.sectionTitle}>Filter by topic</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.topicScroll}>
          <TouchableOpacity style={[styles.topicChip, !topic && styles.topicChipActive]} onPress={() => setTopic(null)}>
            <Text style={[styles.topicText, !topic && styles.topicTextActive]}>All</Text>
          </TouchableOpacity>
          {TOPICS.map(t => (
            <TouchableOpacity key={t} style={[styles.topicChip, topic === t && styles.topicChipActive]} onPress={() => setTopic(t)}>
              <Text style={[styles.topicText, topic === t && styles.topicTextActive]}>{t}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <Text style={styles.sectionTitle}>Pick a session</Text>
        {PRESETS.map(p => (
          <TouchableOpacity
            key={p.key}
            style={[styles.presetCard, busy !== null && styles.presetCardDisabled]}
            disabled={busy !== null}
            onPress={() => start(p)}
          >
            <View style={styles.presetIcon}>
              {p.key === 'quick' ? <Zap size={22} color="#6366f1" /> :
               p.key === 'adaptive' ? <Sparkles size={22} color="#6366f1" /> :
               <BookOpen size={22} color="#6366f1" />}
            </View>
            <View style={styles.presetText}>
              <Text style={styles.presetTitle}>{p.title}</Text>
              <Text style={styles.presetDesc}>{p.desc}</Text>
            </View>
            {busy === p.key && <Text style={styles.loading}>...</Text>}
          </TouchableOpacity>
        ))}

        {busy !== null && (
          <Text style={styles.waitNote}>
            Loading questions... The first load can take 1-2 minutes. Please keep the app open.
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b', marginBottom: 4 },
  subtitle: { fontSize: 14, color: '#64748b', marginBottom: 20 },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 10 },
  topicScroll: { marginBottom: 20 },
  topicChip: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, marginRight: 8, backgroundColor: '#fff' },
  topicChipActive: { borderColor: '#6366f1', backgroundColor: '#6366f1' },
  topicText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  topicTextActive: { color: '#fff' },
  presetCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 10, gap: 14, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  presetCardDisabled: { opacity: 0.6 },
  presetIcon: { width: 44, height: 44, backgroundColor: '#eef2ff', borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  presetText: { flex: 1 },
  presetTitle: { fontSize: 15, fontWeight: '700', color: '#1e293b' },
  presetDesc: { fontSize: 12, color: '#64748b', marginTop: 2 },
  loading: { color: '#6366f1', fontWeight: '700' },
  waitNote: { textAlign: 'center', color: '#64748b', fontSize: 12, marginTop: 8 },
});