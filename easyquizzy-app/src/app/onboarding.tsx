import { useRouter } from 'expo-router';
import { useState } from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { patchUser } from '../hooks/useAuth';
import { profileApi } from '../lib/api';

const EXAMS = ['UPSC', 'SSC', 'Banking', 'CAT', 'GRE', 'GMAT', 'JEE', 'NEET', 'Coding interviews', 'GK'];
// There is only one look now (Standard). The server still gets ui_mode = 'standard' so nothing else has to change.
const UI_MODE = 'standard';

export default function Onboarding() {
  const router = useRouter();
  const [exams, setExams] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  function toggleExam(e: string) {
    setExams(prev => prev.includes(e) ? prev.filter(x => x !== e) : [...prev, e]);
  }

  async function finish() {
    setBusy(true);
    try {
      await profileApi.onboard(exams, UI_MODE);
      // the whole app knows at once that onboarding is done (otherwise Home could still see the old
      // "not onboarded" user for a few seconds and send the student back here)
      await patchUser({ onboarded: true, target_exams: exams, ui_mode: UI_MODE });
      router.replace('/(tabs)' as any);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
        <View>
            <Text style={styles.title}>What are you preparing for?</Text>
            <Text style={styles.subtitle}>Pick all that apply.</Text>
            <View style={styles.grid}>
              {EXAMS.map(e => (
                <TouchableOpacity
                  key={e}
                  style={[styles.chip, exams.includes(e) && styles.chipActive]}
                  onPress={() => toggleExam(e)}
                >
                  <Text style={[styles.chipText, exams.includes(e) && styles.chipTextActive]}>{e}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.nextBtn, exams.length === 0 && styles.nextBtnDisabled]}
          disabled={exams.length === 0 || busy}
          onPress={finish}
        >
          <Text style={styles.nextBtnText}>{busy ? 'Loading...' : 'Finish'}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  progress: { flexDirection: 'row', gap: 8, padding: 20, paddingBottom: 0 },
  progressBar: { flex: 1, height: 6, borderRadius: 3 },
  progressActive: { backgroundColor: '#6366f1' },
  progressInactive: { backgroundColor: '#e2e8f0' },
  scroll: { flex: 1, padding: 20 },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b', marginBottom: 8 },
  subtitle: { fontSize: 14, color: '#64748b', marginBottom: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: { borderWidth: 2, borderColor: '#e2e8f0', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  chipActive: { borderColor: '#6366f1', backgroundColor: '#eef2ff' },
  chipText: { fontSize: 14, fontWeight: '600', color: '#475569' },
  chipTextActive: { color: '#6366f1' },
  modeList: { gap: 12 },
  modeCard: { borderWidth: 2, borderColor: '#e2e8f0', borderRadius: 16, padding: 20 },
  modeCardActive: { borderColor: '#6366f1', backgroundColor: '#eef2ff' },
  modeTitle: { fontSize: 16, fontWeight: '700', color: '#1e293b', marginBottom: 4 },
  modeDesc: { fontSize: 13, color: '#64748b' },
  footer: { flexDirection: 'row', gap: 12, padding: 20 },
  backBtn: { flex: 1, borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  backBtnText: { fontSize: 15, fontWeight: '600', color: '#475569' },
  nextBtn: { flex: 2, backgroundColor: '#6366f1', borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  nextBtnDisabled: { backgroundColor: '#c7d2fe' },
  nextBtnText: { fontSize: 15, fontWeight: '700', color: '#fff' },
});