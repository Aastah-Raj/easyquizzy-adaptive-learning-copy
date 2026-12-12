import { useLocalSearchParams, useRouter } from 'expo-router';
import { Check, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SpeakerButton } from '../../components/speaker-button';
import { useAuth } from '../../hooks/useAuth';
import { loadPractice, PracticeRecord } from '../../lib/progress';

// The report of ONE finished practice (saved on the phone): every answered question again, with your
// answer, the correct one, and the explanation in English and Hindi. Opened from Profile -> My Progress
// -> a row under "Recent practices".

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateText = (ms: number) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; };

export default function PracticeReportScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [record, setRecord] = useState<PracticeRecord | null>(null);

  useEffect(() => {
    let alive = true;
    loadPractice(String(user?.id ?? 'guest')).then((list) => {
      if (!alive) return;
      const found = list.find((r) => r.id === String(id));
      if (found && found.review && found.review.length > 0) {
        setRecord(found);
        setState('ready');
      } else {
        setState('missing');
      }
    });
    return () => { alive = false; };
  }, [id, user?.id]);

  if (state === 'loading') {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#6366f1" />
      </SafeAreaView>
    );
  }

  if (state === 'missing' || !record) {
    return (
      <SafeAreaView style={[styles.container, styles.center]}>
        <Text style={styles.errTitle}>Report not available</Text>
        <Text style={styles.errText}>This practice has no saved question detail (it may be from before this report was added).</Text>
        <TouchableOpacity style={styles.linkBtn} onPress={() => router.back()}>
          <Text style={styles.linkText}>Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{record.levelLabel}</Text>
        <Text style={styles.sub}>{dateText(record.at)}  ·  {record.score}/{record.total} correct</Text>

        {record.review!.map((x, i) => {
          const isCorrect = x.selectedIndex === x.correctIndex;
          return (
            <View key={i} style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.qMeta}>Q{i + 1}</Text>
                {isCorrect ? (
                  <View style={styles.correctBadge}><Check size={12} color="#10b981" /><Text style={styles.correctText}>Correct</Text></View>
                ) : (
                  <View style={styles.wrongBadge}><X size={12} color="#ef4444" /><Text style={styles.wrongText}>Incorrect</Text></View>
                )}
              </View>
              <View style={styles.qRow}>
                <Text style={[styles.qText, styles.qTextFlex]}>{x.question}</Text>
                <SpeakerButton text={x.question} />
              </View>
              {x.options.map((opt, oi) => {
                const optCorrect = oi === x.correctIndex;
                const optPicked = oi === x.selectedIndex;
                return (
                  <View key={oi} style={[styles.option, optCorrect && styles.optionCorrect, !optCorrect && optPicked && styles.optionWrong]}>
                    <Text style={styles.optionText}>{opt}</Text>
                  </View>
                );
              })}
              <View style={styles.expBlock}>
                <View style={styles.qRow}>
                  <View style={styles.qTextFlex}>
                    <Text style={styles.expLabel}>Explanation (English)</Text>
                    <Text style={styles.expText}>{x.en}</Text>
                  </View>
                  <SpeakerButton text={x.en} />
                </View>
                <View style={styles.expDivider} />
                <View style={styles.qRow}>
                  <View style={styles.qTextFlex}>
                    <Text style={styles.expLabel}>व्याख्या (हिंदी)</Text>
                    <Text style={styles.expText}>{x.hi}</Text>
                  </View>
                  <SpeakerButton text={x.hi} />
                </View>
              </View>
            </View>
          );
        })}

        <TouchableOpacity style={styles.linkBtn} onPress={() => router.back()}>
          <Text style={styles.linkText}>Back</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '800', color: '#1e293b' },
  sub: { fontSize: 13, color: '#64748b', marginTop: 4, marginBottom: 14 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  qMeta: { fontSize: 12, fontWeight: '700', color: '#94a3b8' },
  correctBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  correctText: { fontSize: 12, color: '#10b981', fontWeight: '600' },
  wrongBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  wrongText: { fontSize: 12, color: '#ef4444', fontWeight: '600' },
  qRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  qTextFlex: { flex: 1 },
  qText: { fontSize: 15, fontWeight: '600', color: '#1e293b', marginBottom: 10, lineHeight: 21 },
  option: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 10, padding: 10, marginBottom: 6 },
  optionCorrect: { borderColor: '#10b981', backgroundColor: '#d1fae5' },
  optionWrong: { borderColor: '#ef4444', backgroundColor: '#fee2e2' },
  optionText: { fontSize: 14, color: '#1e293b' },
  expBlock: { backgroundColor: '#f1f5f9', borderRadius: 10, padding: 12, marginTop: 10 },
  expLabel: { fontSize: 11, fontWeight: '800', color: '#6366f1', marginBottom: 4 },
  expText: { fontSize: 13, color: '#475569', lineHeight: 19 },
  expDivider: { height: 1, backgroundColor: '#e2e8f0', marginVertical: 10 },
  errTitle: { fontSize: 18, fontWeight: '700', color: '#1e293b', marginBottom: 8 },
  errText: { fontSize: 14, color: '#64748b', textAlign: 'center', marginBottom: 12 },
  linkBtn: { marginTop: 14, alignItems: 'center' },
  linkText: { color: '#6366f1', fontSize: 14, fontWeight: '600' },
});
