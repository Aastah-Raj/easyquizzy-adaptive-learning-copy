import { useLocalSearchParams, useRouter } from 'expo-router';
import { Swords, Trophy } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAuth } from '../../hooks/useAuth';
import { battleApi } from '../../lib/api';

type Answer = { idx: number; selected: number; correct: boolean; time_ms: number };

type Room = {
  id: string;
  status: 'waiting' | 'active' | 'finished';
  topic: string;
  difficulty: number;
  num_questions: number;
  current_idx: number;
  host_id: string;
  opponent_id: string | null;
  host_score: number;
  opponent_score: number;
  host_answers: Answer[] | null;
  opponent_answers: Answer[] | null;
  winner_id: string | null;
  // Only present while status is 'active'. The correct answer is never sent.
  question: { id: string; question: string; options: string[] } | null;
};

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function topicLabel(topic: string): string {
  if (!topic || topic.trim().toLowerCase() === 'general') return 'Any subject';
  return topic
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function levelLabel(difficulty: number): string {
  return difficulty > 0 ? `Level ${difficulty}` : 'Any level';
}

export default function BattleRoom() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();

  const [room, setRoom] = useState<Room | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answeredLocal, setAnsweredLocal] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Refs so the unmount cleanup always sees the latest values.
  const roomRef = useRef<Room | null>(null);
  const userIdRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const lockedIdx = useRef<number | null>(null);      // question we already sent an answer for
  const questionStart = useRef<number>(Date.now());

  useEffect(() => { userIdRef.current = user?.id ?? null; }, [user?.id]);

  // Poll the room every 2 seconds.
  useEffect(() => {
    if (!id) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    async function load() {
      try {
        const data: Room = await battleApi.getRoom(id);
        if (stopped) return;
        roomRef.current = data;
        setRoom(data);
        setError(null);
        if (data.status === 'finished' && timer) clearInterval(timer);
      } catch (e: any) {
        if (stopped) return;
        setError(e?.message ?? 'Could not load the match');
      }
    }

    load();
    timer = setInterval(load, 2000);
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
    };
  }, [id]);

  // Leaving the screen while still waiting as host -> remove the waiting room.
  useEffect(() => {
    return () => {
      const r = roomRef.current;
      const uid = userIdRef.current;
      if (r && r.status === 'waiting' && uid && r.host_id === uid && !cancelledRef.current) {
        cancelledRef.current = true;
        battleApi.cancel(r.id).catch(() => {});
      }
    };
  }, []);

  // New question (or match just became active): reset selection and timer.
  const currentIdx = room?.current_idx ?? 0;
  const status = room?.status;
  useEffect(() => {
    setAnsweredLocal(false);
    setSelected(null);
    lockedIdx.current = null;
    questionStart.current = Date.now();
  }, [currentIdx, status]);

  const isHost = !!user && !!room && user.id === room.host_id;
  const myAnswers: Answer[] = (isHost ? room?.host_answers : room?.opponent_answers) ?? [];
  const iAnswered = answeredLocal || myAnswers.some(a => a.idx === currentIdx);

  async function choose(i: number) {
    if (!room || iAnswered) return;
    const idx = room.current_idx;
    if (lockedIdx.current === idx) return;   // double tap guard (state update is async)
    lockedIdx.current = idx;
    setAnsweredLocal(true);
    setSelected(i);
    try {
      await battleApi.answer(room.id, idx, i, Date.now() - questionStart.current);
    } catch (e: any) {
      const msg = String(e?.message ?? '');
      if (msg.includes('moved on')) return;   // question already advanced, nothing to do
      // Let the player try again if we are still on the same question.
      if (roomRef.current?.current_idx === idx) {
        lockedIdx.current = null;
        setAnsweredLocal(false);
        setSelected(null);
      }
      Alert.alert('Error', msg || 'Could not send your answer');
    }
  }

  async function cancel() {
    if (!room || cancelling) return;
    setCancelling(true);
    try {
      const res = await battleApi.cancel(room.id);
      if (res && res.cancelled === false) {
        // Someone joined at this very moment: the match is starting, stay here.
        setCancelling(false);
        return;
      }
      cancelledRef.current = true;
      router.replace('/(tabs)/battle' as any);
    } catch (e: any) {
      setCancelling(false);
      Alert.alert('Error', e?.message ?? 'Could not cancel');
    }
  }

  // ── All hooks are above this line; early returns are safe below ──

  if (!room || !user) {
    if (error) {
      return (
        <SafeAreaView style={styles.container}>
          <View style={styles.center}>
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={() => router.replace('/(tabs)/battle' as any)}>
              <Text style={styles.primaryBtnText}>Back to Battle</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      );
    }
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#6366f1" />
          <Text style={styles.mutedText}>Loading match...</Text>
        </View>
      </SafeAreaView>
    );
  }

  const myScore = isHost ? room.host_score : room.opponent_score;
  const oppScore = isHost ? room.opponent_score : room.host_score;

  // ── Waiting for an opponent ──
  if (room.status === 'waiting') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#6366f1" />
          <Text style={styles.bigText}>Searching for opponent</Text>
          <View style={styles.infoCard}>
            <Text style={styles.infoLine}>Subject: {topicLabel(room.topic)}</Text>
            <Text style={styles.infoLine}>Level: {levelLabel(room.difficulty)}</Text>
            <Text style={styles.infoLine}>Questions: {room.num_questions}</Text>
          </View>
          {isHost && (
            <TouchableOpacity style={[styles.secondaryBtn, cancelling && styles.btnDisabled]} disabled={cancelling} onPress={cancel}>
              <Text style={styles.secondaryBtnText}>{cancelling ? 'Cancelling...' : 'Cancel'}</Text>
            </TouchableOpacity>
          )}
        </View>
      </SafeAreaView>
    );
  }

  // ── Finished ──
  if (room.status === 'finished') {
    const draw = room.winner_id === null;
    const won = !draw && room.winner_id === user.id;
    const title = draw ? 'Draw' : won ? 'Victory!' : 'Defeat';
    const color = draw ? '#64748b' : won ? '#16a34a' : '#dc2626';
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          {won ? <Trophy size={56} color={color} /> : <Swords size={56} color={color} />}
          <Text style={[styles.resultTitle, { color }]}>{title}</Text>
          <View style={styles.scoreRow}>
            <View style={styles.scoreBox}>
              <Text style={styles.scoreLabel}>You</Text>
              <Text style={styles.scoreValue}>{myScore}</Text>
            </View>
            <Text style={styles.scoreDash}>-</Text>
            <View style={styles.scoreBox}>
              <Text style={styles.scoreLabel}>Opponent</Text>
              <Text style={styles.scoreValue}>{oppScore}</Text>
            </View>
          </View>
          <TouchableOpacity style={styles.primaryBtn} onPress={() => router.replace('/(tabs)/battle' as any)}>
            <Text style={styles.primaryBtnText}>Play again</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => router.replace('/(tabs)' as any)}>
            <Text style={styles.secondaryBtnText}>Home</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── Active ──
  const question = room.question;
  const options = question?.options ?? [];
  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <Text style={styles.headerScore}>You {myScore}</Text>
          <Text style={styles.headerQ}>Q {room.current_idx + 1}/{room.num_questions}</Text>
          <Text style={styles.headerScore}>Opp {oppScore}</Text>
        </View>

        {!question ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#6366f1" />
            <Text style={styles.mutedText}>Loading question...</Text>
          </View>
        ) : (
          <>
            <View style={styles.questionCard}>
              <Text style={styles.questionText}>{question.question}</Text>
            </View>

            {options.map((opt, i) => (
              <TouchableOpacity
                key={i}
                style={[styles.option, selected === i && styles.optionSelected, iAnswered && selected !== i && styles.optionDimmed]}
                disabled={iAnswered}
                onPress={() => choose(i)}
              >
                <View style={[styles.letter, selected === i && styles.letterSelected]}>
                  <Text style={[styles.letterText, selected === i && styles.letterTextSelected]}>{LETTERS[i] ?? String(i + 1)}</Text>
                </View>
                <Text style={styles.optionText}>{opt}</Text>
              </TouchableOpacity>
            ))}

            {iAnswered && (
              <View style={styles.statusRow}>
                <ActivityIndicator size="small" color="#6366f1" />
                <Text style={styles.mutedText}>Waiting for opponent...</Text>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 20, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  mutedText: { fontSize: 13, color: '#64748b' },
  errorText: { fontSize: 14, color: '#dc2626', textAlign: 'center' },
  bigText: { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  infoCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, alignSelf: 'stretch', shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  infoLine: { fontSize: 14, color: '#475569', marginVertical: 2, fontWeight: '600' },
  primaryBtn: { backgroundColor: '#6366f1', borderRadius: 14, paddingVertical: 14, paddingHorizontal: 32, alignSelf: 'stretch', alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  secondaryBtn: { borderWidth: 1.5, borderColor: '#e2e8f0', backgroundColor: '#fff', borderRadius: 14, paddingVertical: 14, paddingHorizontal: 32, alignSelf: 'stretch', alignItems: 'center' },
  secondaryBtnText: { color: '#475569', fontWeight: '700', fontSize: 16 },
  btnDisabled: { opacity: 0.6 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fff', borderRadius: 16, padding: 14, marginBottom: 16, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  headerScore: { fontSize: 15, fontWeight: '800', color: '#1e293b' },
  headerQ: { fontSize: 13, fontWeight: '700', color: '#6366f1' },
  questionCard: { backgroundColor: '#fff', borderRadius: 16, padding: 18, marginBottom: 14, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  questionText: { fontSize: 17, fontWeight: '700', color: '#1e293b', lineHeight: 24 },
  option: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 14, padding: 14, marginBottom: 10, gap: 12 },
  optionSelected: { borderColor: '#6366f1', backgroundColor: '#eef2ff' },
  optionDimmed: { opacity: 0.55 },
  letter: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center' },
  letterSelected: { backgroundColor: '#6366f1' },
  letterText: { fontSize: 13, fontWeight: '800', color: '#475569' },
  letterTextSelected: { color: '#fff' },
  optionText: { flex: 1, fontSize: 15, color: '#1e293b' },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 8 },
  resultTitle: { fontSize: 36, fontWeight: '800' },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 20, marginVertical: 8 },
  scoreBox: { alignItems: 'center' },
  scoreLabel: { fontSize: 13, color: '#64748b', fontWeight: '600' },
  scoreValue: { fontSize: 40, fontWeight: '800', color: '#1e293b' },
  scoreDash: { fontSize: 28, color: '#94a3b8', fontWeight: '700' },
});