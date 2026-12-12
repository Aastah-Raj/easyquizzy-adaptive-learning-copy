import { useLocalSearchParams, useRouter } from 'expo-router';
import { Check, Trophy, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Modal, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SpeakerButton } from '../../../components/speaker-button';
import { POINTS_NAME } from '../../../lib/labels';

interface Review {
  question_id: string;
  question: string;
  options: string[];
  correct_index: number;
  selected_index: number | null;
  is_correct: boolean;
  explanation: string | null;
  topic: string;
  difficulty: number;
}

interface NewBadge { code: string; name: string; description?: string; icon?: string }

interface ResultPayload {
  attempt: { id: string; score: number; total: number; accuracy: number; theta: number; avg_time_ms: number };
  review: Review[];
  topicBreakdown: { topic: string; correct: number; total: number; accuracy: number }[];
  skill: { theta: number };
  gamification?: { xp_earned: number; new_badges: NewBadge[] };
}

export default function ExamResults() {
  const router = useRouter();
  const { data: dataParam } = useLocalSearchParams<{ data: string }>();
  const [data, setData] = useState<ResultPayload | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [showBadges, setShowBadges] = useState(false); // NEW

  useEffect(() => {
    if (dataParam) {
      try {
        // expo-router already decodes the param, so we parse directly.
        setData(JSON.parse(dataParam));
      } catch (err) {
        console.error('Failed to parse dataParam:', err);
        try {
          // Fallback: in case it was double-encoded somewhere upstream
          setData(JSON.parse(decodeURIComponent(dataParam)));
        } catch (err2) {
          console.error('Fallback parse also failed:', err2);
          setParseError('Could not load your results. Please try again.');
        }
      }
    }
  }, [dataParam]);

  // NEW: open the "New badge!" popup when the result has new badges
  useEffect(() => {
    if (data?.gamification?.new_badges?.length) setShowBadges(true);
  }, [data]);

  if (parseError) {
    return (
      <View style={styles.center}>
        <Text>{parseError}</Text>
        <TouchableOpacity style={styles.homeBtn} onPress={() => router.replace('/(tabs)' as any)}>
          <Text style={styles.homeBtnText}>Back to home</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!data) return <View style={styles.center}><Text>Loading...</Text></View>;

  const { attempt, review, topicBreakdown, gamification } = data;
  const pct = Math.round((attempt.accuracy ?? 0) * 100);

  return (
    <SafeAreaView style={styles.container}>
      {/* NEW: New badge popup */}
      <Modal visible={showBadges} transparent animationType="fade" onRequestClose={() => setShowBadges(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>New badge!</Text>
            {(gamification?.new_badges ?? []).map(b => (
              <View key={b.code} style={styles.modalBadgeRow}>
                <Text style={styles.modalEmoji}>{b.icon ?? '🏅'}</Text>
                <Text style={styles.modalBadge}>{b.name}</Text>
                {!!b.description && <Text style={styles.modalDesc}>{b.description}</Text>}
              </View>
            ))}
            <TouchableOpacity style={styles.modalBtn} onPress={() => setShowBadges(false)}>
              <Text style={styles.modalBtnText}>Awesome!</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <ScrollView contentContainerStyle={styles.content}>
        {/* Hero */}
        <View style={styles.hero}>
          <Trophy size={40} color="#fff" />
          <Text style={styles.heroScore}>{attempt.score}/{attempt.total}</Text>
          <Text style={styles.heroPct}>{pct}% correct</Text>
          {gamification && gamification.xp_earned > 0 && (
            <View style={styles.xpBadge}>
              <Text style={styles.xpBadgeText}>⚡ +{gamification.xp_earned} {POINTS_NAME}</Text>
            </View>
          )}
          <View style={styles.heroStats}>
            <HeroStat label="Ability θ" value={Number(data.skill.theta).toFixed(2)} />
            <HeroStat label="Avg time" value={`${Math.round((attempt.avg_time_ms ?? 0) / 1000)}s`} />
          </View>
        </View>

        {/* Topic breakdown */}
        <Text style={styles.sectionTitle}>Topic breakdown</Text>
        {topicBreakdown.map(t => (
          <View key={t.topic} style={styles.topicCard}>
            <View style={styles.topicRow}>
              <Text style={styles.topicName}>{t.topic}</Text>
              <Text style={[styles.topicPct, { color: t.accuracy >= 0.8 ? '#10b981' : t.accuracy >= 0.5 ? '#f59e0b' : '#ef4444' }]}>
                {Math.round(t.accuracy * 100)}%
              </Text>
            </View>
            <Text style={styles.topicDetail}>{t.correct}/{t.total} correct</Text>
            <View style={styles.topicProgressBg}>
              <View style={[styles.topicProgressFill, { width: `${t.accuracy * 100}%`, backgroundColor: t.accuracy >= 0.8 ? '#10b981' : t.accuracy >= 0.5 ? '#f59e0b' : '#ef4444' }]} />
            </View>
          </View>
        ))}

        {/* Review */}
        <Text style={styles.sectionTitle}>Review answers</Text>
        {review.map((r, i) => (
          <View key={r.question_id} style={styles.reviewCard}>
            <View style={styles.reviewHeader}>
              <Text style={styles.reviewTopic}>Q{i + 1} · {r.topic}</Text>
              {r.is_correct ? (
                <View style={styles.correctBadge}><Check size={12} color="#10b981" /><Text style={styles.correctText}>Correct</Text></View>
              ) : (
                <View style={styles.wrongBadge}><X size={12} color="#ef4444" /><Text style={styles.wrongText}>Incorrect</Text></View>
              )}
            </View>
            <View style={styles.qRow}>
              <Text style={[styles.reviewQuestion, styles.qTextFlex]}>{r.question}</Text>
              <SpeakerButton text={r.question} />
            </View>
            {r.options.map((opt, oi) => {
              const isCorrect = oi === r.correct_index;
              const isPicked = oi === r.selected_index;
              return (
                <View key={oi} style={[styles.reviewOption, isCorrect && styles.reviewOptionCorrect, !isCorrect && isPicked && styles.reviewOptionWrong]}>
                  <Text style={styles.reviewOptionText}>{String.fromCharCode(65 + oi)}. {opt}</Text>
                </View>
              );
            })}
            {r.explanation && (
              <View style={[styles.explanation, styles.qRow]}>
                <Text style={[styles.explanationText, styles.qTextFlex]}>💡 {r.explanation}</Text>
                <SpeakerButton text={r.explanation} />
              </View>
            )}
          </View>
        ))}

        {/* Buttons */}
        <TouchableOpacity style={styles.practiceBtn} onPress={() => router.replace('/(tabs)/practice' as any)}>
          <Text style={styles.practiceBtnText}>Practice again</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.homeBtn} onPress={() => router.replace('/(tabs)' as any)}>
          <Text style={styles.homeBtnText}>Back to home</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.heroStat}>
      <Text style={styles.heroStatLabel}>{label}</Text>
      <Text style={styles.heroStatValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  content: { paddingBottom: 40 },
  hero: { backgroundColor: '#6366f1', padding: 24, alignItems: 'center', paddingBottom: 32 },
  heroScore: { fontSize: 40, fontWeight: '800', color: '#fff', marginTop: 8 },
  heroPct: { fontSize: 15, color: '#c7d2fe', marginTop: 4 },
  xpBadge: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6, marginTop: 10 },
  xpBadgeText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  heroStats: { flexDirection: 'row', gap: 12, marginTop: 16 },
  heroStat: { backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 12, padding: 12, alignItems: 'center', minWidth: 100 },
  heroStatLabel: { color: '#c7d2fe', fontSize: 11, marginBottom: 4 },
  heroStatValue: { color: '#fff', fontSize: 18, fontWeight: '700' },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', padding: 20, paddingBottom: 10 },
  topicCard: { backgroundColor: '#fff', borderRadius: 14, padding: 14, marginHorizontal: 20, marginBottom: 8, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  topicRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  topicName: { fontSize: 15, fontWeight: '700', color: '#1e293b' },
  topicPct: { fontSize: 16, fontWeight: '800' },
  topicDetail: { fontSize: 12, color: '#94a3b8', marginBottom: 8 },
  topicProgressBg: { height: 6, backgroundColor: '#e2e8f0', borderRadius: 3 },
  topicProgressFill: { height: 6, borderRadius: 3 },
  reviewCard: { backgroundColor: '#fff', borderRadius: 14, padding: 16, marginHorizontal: 20, marginBottom: 10, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  reviewHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  reviewTopic: { fontSize: 12, color: '#94a3b8', fontWeight: '600' },
  correctBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  correctText: { fontSize: 12, color: '#10b981', fontWeight: '600' },
  wrongBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  wrongText: { fontSize: 12, color: '#ef4444', fontWeight: '600' },
  reviewQuestion: { fontSize: 14, fontWeight: '600', color: '#1e293b', marginBottom: 10, lineHeight: 20 },
  qRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  qTextFlex: { flex: 1, marginBottom: 0 },
  reviewOption: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, padding: 10, marginBottom: 6 },
  reviewOptionCorrect: { borderColor: '#10b981', backgroundColor: '#d1fae5' },
  reviewOptionWrong: { borderColor: '#ef4444', backgroundColor: '#fee2e2' },
  reviewOptionText: { fontSize: 13, color: '#1e293b' },
  explanation: { backgroundColor: '#f1f5f9', borderRadius: 8, padding: 10, marginTop: 8 },
  explanationText: { fontSize: 12, color: '#475569', lineHeight: 18 },
  practiceBtn: { backgroundColor: '#6366f1', borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginHorizontal: 20, marginTop: 20 },
  practiceBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  homeBtn: { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginHorizontal: 20, marginTop: 10, backgroundColor: '#fff' },
  homeBtnText: { color: '#475569', fontWeight: '600', fontSize: 15 },

  // NEW: badge popup styles
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  modalCard: { backgroundColor: '#fff', borderRadius: 20, padding: 24, alignItems: 'center', width: '100%', maxWidth: 340 },
  modalEmoji: { fontSize: 44 },
  modalBadgeRow: { alignItems: 'center', marginTop: 14 },
  modalDesc: { fontSize: 12, color: '#64748b', marginTop: 2, textAlign: 'center' },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#1e293b', marginTop: 8 },
  modalBadge: { fontSize: 16, fontWeight: '700', color: '#6366f1', marginTop: 8 },
  modalBtn: { backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 32, marginTop: 20 },
  modalBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});