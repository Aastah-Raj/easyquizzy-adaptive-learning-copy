import { useRouter } from 'expo-router';
import { Swords } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { battleApi } from '../../lib/api';

const TOPICS = ['math', 'english', 'gk', 'science', 'reasoning', 'cs'];
const DIFFICULTIES = [1, 2, 3, 4, 5];
const QUESTION_COUNTS = [3, 5, 7, 10];

export default function Battle() {
  const router = useRouter();
  const [topic, setTopic] = useState('gk');
  const [difficulty, setDifficulty] = useState(3);
  const [num, setNum] = useState(5);
  const [busy, setBusy] = useState(false);

  async function findMatch() {
    setBusy(true);
    try {
      const data = await battleApi.join(topic, difficulty, num);
      router.push(`/battle/${data.room_id}` as any);
    } catch (err: any) {
      Alert.alert('Error', err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <View style={styles.header}>
          <Swords size={28} color="#6366f1" />
          <View style={styles.headerText}>
            <Text style={styles.title}>Battle</Text>
            <Text style={styles.subtitle}>Real-time 1v1 — fastest correct answers win.</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Topic</Text>
          <View style={styles.chips}>
            {TOPICS.map(t => (
              <TouchableOpacity key={t} style={[styles.chip, topic === t && styles.chipActive]} onPress={() => setTopic(t)}>
                <Text style={[styles.chipText, topic === t && styles.chipTextActive]}>{t}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>Difficulty</Text>
          <View style={styles.chips}>
            {DIFFICULTIES.map(d => (
              <TouchableOpacity key={d} style={[styles.chip, difficulty === d && styles.chipActive]} onPress={() => setDifficulty(d)}>
                <Text style={[styles.chipText, difficulty === d && styles.chipTextActive]}>Level {d}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>Questions</Text>
          <View style={styles.chips}>
            {QUESTION_COUNTS.map(n => (
              <TouchableOpacity key={n} style={[styles.chip, num === n && styles.chipActive]} onPress={() => setNum(n)}>
                <Text style={[styles.chipText, num === n && styles.chipTextActive]}>{n}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <TouchableOpacity style={[styles.findBtn, busy && styles.findBtnDisabled]} disabled={busy} onPress={findMatch}>
            <Swords size={18} color="#fff" />
            <Text style={styles.findBtnText}>{busy ? 'Finding...' : 'Find opponent'}</Text>
          </TouchableOpacity>
        </View>

        {busy && (
          <Text style={styles.waitNote}>
            Setting up your match... The first load can take 1-2 minutes. Please keep the app open.
          </Text>
        )}

        <Text style={styles.hint}>We'll match you with the next quizzer queueing for the same topic & difficulty.</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 },
  headerText: { flex: 1 },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b' },
  subtitle: { fontSize: 13, color: '#64748b' },
  card: { backgroundColor: '#fff', borderRadius: 20, padding: 20, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  label: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 10, marginTop: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  chipActive: { borderColor: '#6366f1', backgroundColor: '#6366f1' },
  chipText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  chipTextActive: { color: '#fff' },
  findBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#6366f1', borderRadius: 14, paddingVertical: 16, marginTop: 20, gap: 8 },
  findBtnDisabled: { backgroundColor: '#c7d2fe' },
  findBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  waitNote: { textAlign: 'center', color: '#64748b', fontSize: 12, marginTop: 12 },
  hint: { textAlign: 'center', color: '#94a3b8', fontSize: 12, marginTop: 16 },
});