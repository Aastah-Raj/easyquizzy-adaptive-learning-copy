import { useRouter } from 'expo-router';
import { useState } from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { patchUser } from '../hooks/useAuth';
import { profileApi } from '../lib/api';
import { POINTS_NAME } from '../lib/labels';

const EXAMS = ['UPSC', 'SSC', 'Banking', 'CAT', 'GRE', 'GMAT', 'JEE', 'NEET', 'Coding interviews', 'GK'];
const MODES = [
  { value: 'standard', title: 'Standard', desc: 'Clean, professional UI.' },
  { value: 'gamified', title: 'Gamified', desc: `Streaks, ${POINTS_NAME}, vivid colors.` },
];

export default function Onboarding() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [exams, setExams] = useState<string[]>([]);
  const [uiMode, setUiMode] = useState('standard');
  const [busy, setBusy] = useState(false);

  function toggleExam(e: string) {
    setExams(prev => prev.includes(e) ? prev.filter(x => x !== e) : [...prev, e]);
  }

  async function finish() {
    setBusy(true);
    try {
      await profileApi.onboard(exams, uiMode);
      // the whole app knows at once that onboarding is done (otherwise Home could still see the old
      // "not onboarded" user for a few seconds and send the student back here)
      await patchUser({ onboarded: true, target_exams: exams, ui_mode: uiMode });
      router.replace('/(tabs)' as any);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Progress */}
      <View style={styles.progress}>
        {[0, 1].map(i => (
          <View key={i} style={[styles.progressBar, i <= step ? styles.progressActive : styles.progressInactive]} />
        ))}
      </View>

      <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
        {step === 0 && (
          <View>
            <Text style={styles.title}>What are you preparing for?</Text>
            <Text style={styles.subtitle}>Pick all that apply — you can change this later.</Text>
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
        )}

        {step === 1 && (
          <View>
            <Text style={styles.title}>Pick your vibe</Text>
            <Text style={styles.subtitle}>Two looks — same powerful engine.</Text>
            <View style={styles.modeList}>
              {MODES.map(m => (
                <TouchableOpacity
                  key={m.value}
                  style={[styles.modeCard, uiMode === m.value && styles.modeCardActive]}
                  onPress={() => setUiMode(m.value)}
                >
                  <Text style={styles.modeTitle}>{m.title}</Text>
                  <Text style={styles.modeDesc}>{m.desc}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {step === 1 && (
          <TouchableOpacity style={styles.backBtn} onPress={() => setStep(0)}>
            <Text style={styles.backBtnText}>Back</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={[styles.nextBtn, (step === 0 && exams.length === 0) && styles.nextBtnDisabled]}
          disabled={step === 0 && exams.length === 0}
          onPress={() => step === 0 ? setStep(1) : finish()}
        >
          <Text style={styles.nextBtnText}>{busy ? 'Loading...' : step === 0 ? 'Continue' : 'Finish'}</Text>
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