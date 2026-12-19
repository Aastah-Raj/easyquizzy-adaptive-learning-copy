import { useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AccountGroup, EmailCard, NameCard, PhoneCard, SchoolCard } from '../components/account-cards';
import { useAuth } from '../hooks/useAuth';
import { useSettings } from '../lib/settings';

// ---- Show / hide switches for the Settings screen ---------------------------------------------
// Nothing was deleted: the code is still here. To bring a part back, set its switch to true.
const SHOW_QUESTION_COUNTS_SWITCH = false;   // "Number of questions" switch (removed from the screen)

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

  const displayName = user?.display_name?.trim() || 'Student';
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* fixed top bar */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={goBack}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ChevronLeft size={26} color="#1e293b" />
        </TouchableOpacity>
        <Text style={styles.topTitle}>Settings</Text>
        <View style={styles.backBtn} />
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {/* who is signed in */}
          <View style={styles.profileHead}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initial}</Text>
            </View>
            <Text style={styles.profileName} numberOfLines={1}>{displayName}</Text>
            {user?.email ? <Text style={styles.profileEmail} numberOfLines={1}>{user.email}</Text> : null}
          </View>

          <Text style={styles.sectionTitle}>ACCOUNT</Text>
          <AccountGroup>
            <NameCard />
            <SchoolCard schoolName={user?.school_name ?? null} hasSchool={!!user?.school_id} />
            <EmailCard email={user?.email ?? ''} />
            <PhoneCard />
          </AccountGroup>

          <Text style={styles.sectionTitle}>PREFERENCES</Text>
          <View style={styles.card}>
            {SHOW_QUESTION_COUNTS_SWITCH ? (
              <View style={[styles.prefRow, styles.prefRowBorder]}>
                <View style={styles.prefText}>
                  <Text style={styles.prefTitle}>Number of questions</Text>
                  <Text style={styles.prefDesc}>Show how many questions each level and session has.</Text>
                </View>
                <Switch
                  value={settings.showQuestionCounts}
                  onValueChange={(v) => void setSetting('showQuestionCounts', v)}
                  trackColor={{ false: '#e2e8f0', true: '#a5b4fc' }}
                  thumbColor={settings.showQuestionCounts ? '#6366f1' : '#f8fafc'}
                />
              </View>
            ) : null}
            <View style={styles.prefRow}>
              <View style={styles.prefText}>
                <Text style={styles.prefTitle}>Extra help text</Text>
                <Text style={styles.prefDesc}>Longer hints on the screens</Text>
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
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  flex: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 80, width: '100%', maxWidth: 640, alignSelf: 'center' },

  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 6 },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  topTitle: { fontSize: 17, fontWeight: '800', color: '#1e293b' },

  profileHead: { alignItems: 'center', paddingTop: 8, paddingBottom: 24 },
  avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#6366f1', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  avatarText: { color: '#fff', fontSize: 30, fontWeight: '800' },
  profileName: { fontSize: 20, fontWeight: '800', color: '#1e293b', maxWidth: '90%' },
  profileEmail: { fontSize: 13, color: '#64748b', marginTop: 2, maxWidth: '90%' },

  sectionTitle: { fontSize: 12, fontWeight: '700', color: '#94a3b8', letterSpacing: 0.8, marginBottom: 8, marginLeft: 4 },
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#e8ecf4', paddingHorizontal: 14, marginBottom: 24 },
  prefRow: { flexDirection: 'row', alignItems: 'center', minHeight: 64, paddingVertical: 10, gap: 12 },
  prefRowBorder: { borderBottomWidth: 1, borderBottomColor: '#eef2f7' },
  prefText: { flex: 1 },
  prefTitle: { fontSize: 15, fontWeight: '700', color: '#1e293b' },
  prefDesc: { fontSize: 12, color: '#64748b', marginTop: 2 },
});