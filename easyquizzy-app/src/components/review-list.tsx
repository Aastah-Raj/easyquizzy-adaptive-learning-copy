// easyquizzy-app/src/components/review-list.tsx   (NEW FILE)
//
// Finished questions one by one: the question, every option, the CORRECT option in
// green, the user's WRONG choice in red, "Your answer" label, and the explanation.
// Used by history-section.tsx (Profile screen).

import { Check, X } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

export type ReviewItem = {
  question_id: string;
  question: string;
  options: string[];
  correct_index: number;
  selected_index?: number | null;
  is_correct?: boolean;
  explanation?: string | null;
  topic?: string | null;      // practice tests
  category?: string | null;   // daily GK
  chapter?: string | null;
};

export function ReviewList({ items }: { items: ReviewItem[] }) {
  if (items.length === 0) {
    return <Text style={styles.empty}>No questions saved for this one.</Text>;
  }
  return (
    <View>
      {items.map((q, i) => {
        const answered = q.selected_index !== null && q.selected_index !== undefined;
        const label = q.topic || q.category;
        return (
          <View key={q.question_id} style={styles.card}>
            <View style={styles.metaRow}>
              <Text style={styles.metaText}>
                Q{i + 1}{label ? ` · ${label}` : ''}{q.chapter && q.chapter !== 'General' ? ` · ${q.chapter}` : ''}
              </Text>
              {!answered && <Text style={styles.notAnswered}>Not answered</Text>}
            </View>
            <Text style={styles.question}>{q.question}</Text>
            {q.options.map((opt, idx) => {
              const isCorrect = idx === q.correct_index;
              const isPicked = answered && idx === q.selected_index;
              const isWrongPick = isPicked && !isCorrect;
              return (
                <View
                  key={idx}
                  style={[styles.option, isCorrect && styles.optionCorrect, isWrongPick && styles.optionWrong]}
                >
                  <Text style={styles.optionText}>
                    {String.fromCharCode(65 + idx)}. {opt}
                    {isPicked ? '   (your answer)' : ''}
                  </Text>
                  {isCorrect && <Check size={16} color="#10b981" />}
                  {isWrongPick && <X size={16} color="#ef4444" />}
                </View>
              );
            })}
            {q.explanation ? (
              <View style={styles.explanation}>
                <Text style={styles.explanationText}>💡 {q.explanation}</Text>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { textAlign: 'center', color: '#94a3b8', fontSize: 12, paddingVertical: 12 },
  card: { backgroundColor: '#f8fafc', borderRadius: 12, padding: 12, marginBottom: 10 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  metaText: { fontSize: 11, color: '#94a3b8', fontWeight: '600' },
  notAnswered: { fontSize: 11, color: '#d97706', fontWeight: '700' },
  question: { fontSize: 14, fontWeight: '600', color: '#1e293b', marginBottom: 8, lineHeight: 20 },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, padding: 10, marginBottom: 6, backgroundColor: '#fff' },
  optionCorrect: { borderColor: '#10b981', backgroundColor: '#d1fae5' },
  optionWrong: { borderColor: '#ef4444', backgroundColor: '#fee2e2' },
  optionText: { flex: 1, fontSize: 13, color: '#1e293b' },
  explanation: { backgroundColor: '#f1f5f9', borderRadius: 8, padding: 10, marginTop: 4 },
  explanationText: { fontSize: 12, color: '#475569', lineHeight: 18 },
});