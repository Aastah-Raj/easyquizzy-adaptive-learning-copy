import { useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { SafeAreaView, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { EmailCard, NameCard, PhoneCard, SchoolCard } from '../components/account-cards';
import { useAuth } from '../hooks/useAuth';
import { useSettings } from '../lib/settings';

// Settings: the account details (name, school, email, phone) and what the screens show.
// Opened with the gear icon in Profile.
export default function SettingsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { settings, setSetting } = useSettings();

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)' as any);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TouchableOpacity style={styles.backRow} onPress={goBack} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <ChevronLeft size={22} color="#6366f1" />
          <Text style={styles.backText}>Back</Text>
        </TouchableOpacity>
        <Text style={styles.title}>Settings</Text>

        <Text style={styles.sectionTitle}>Account</Text>
        <NameCard />
        <SchoolCard schoolName={user?.school_name ?? null} hasSchool={!!user?.school_id} />
        <EmailCard email={user?.email ?? ''} />
        <PhoneCard />

        <Text style={styles.sectionTitle}>What the screens show</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Number of questions</Text>
              <Text style={styles.rowDesc}>Show how many questions each level and session has.</Text>
            </View>
            <Switch
              value={settings.showQuestionCounts}
              onValueChange={(v) => void setSetting('showQuestionCounts', v)}
              trackColor={{ false: '#e2e8f0', true: '#a5b4fc' }}
              thumbColor={settings.showQuestionCounts ? '#6366f1' : '#f8fafc'}
            />
          </View>
          <View style={[styles.row, styles.rowLast]}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Extra help text</Text>
              <Text style={styles.rowDesc}>Show the longer explaining sentences on the screens.</Text>
            </View>
            <Switch
              value={settings.showHelpText}
              onValueChange={(v) => void setSetting('showHelpText', v)}
              trackColor={{ false: '#e2e8f0', true: '#a5b4fc' }}
              thumbColor={settings.showHelpText ? '#6366f1' : '#f8fafc'}
            />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 20, paddingBottom: 40 },
  backRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, alignSelf: 'flex-start' },
  backText: { color: '#6366f1', fontSize: 15, fontWeight: '600' },
  title: { fontSize: 24, fontWeight: '800', color: '#1e293b', marginBottom: 16 },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 10, marginTop: 4 },
  card: { backgroundColor: '#fff', borderRadius: 16, paddingHorizontal: 16, marginBottom: 20, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  rowLast: { borderBottomWidth: 0 },
  rowText: { flex: 1 },
  rowTitle: { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  rowDesc: { fontSize: 12, color: '#64748b', marginTop: 2 },
});