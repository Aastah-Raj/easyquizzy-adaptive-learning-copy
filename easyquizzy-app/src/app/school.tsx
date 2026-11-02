import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
    ActivityIndicator,
    KeyboardAvoidingView, Platform, ScrollView,
    StyleSheet,
    Text, TextInput, TouchableOpacity,
    View
} from "react-native";
import { patchUser, useAuth } from "../hooks/useAuth";
import { ApiError, authApi, profileApi } from "../lib/api";

// "Enter your school code": the screen a signed-in student sees BEFORE Home when he has no school yet
// (students who signed up with Google, students who existed before schools, or anybody the server answered with
// "Please choose your school first."). The root layout (_layout.tsx) sends them here.
// The code is 8 letters/digits, shown as K7M2-QX9P. A school can NOT be changed after it was chosen.

const normalizeCode = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");
const formatCode = (n: string) => (n.length > 4 ? `${n.slice(0, 4)}-${n.slice(4)}` : n);

export default function SchoolScreen() {
  const router = useRouter();
  const { user, loading, signOut, refreshUser } = useAuth();
  const [code, setCode] = useState("");           // normalized
  const [schoolName, setSchoolName] = useState("");
  const [checking, setChecking] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");
  const latestCode = useRef("");

  // Where to go: not signed in -> sign-in page. Has a school now -> on to onboarding / Home.
  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace("/auth" as any);
      return;
    }
    if (user.school_id) {
      router.replace((user.onboarded ? "/(tabs)" : "/onboarding") as any);
    }
  }, [loading, user?.id, user?.school_id, user?.onboarded]);

  const check = async (c: string) => {
    setChecking(true);
    setError("");
    setSchoolName("");
    try {
      const res = await authApi.checkSchoolCode(c);
      if (latestCode.current === c) setSchoolName(res.school_name);
    } catch (err: unknown) {
      // 400 = not a valid code, 429 = too many wrong codes ("Please try again in N minutes")
      if (latestCode.current === c) setError(err instanceof Error ? err.message : "Could not check the code");
    } finally {
      if (latestCode.current === c) setChecking(false);
    }
  };

  const onChange = (t: string) => {
    const n = normalizeCode(t).slice(0, 8);
    latestCode.current = n;
    setCode(n);
    setSchoolName("");
    setError("");
    setChecking(false);
    if (n.length === 8) void check(n);
  };

  const join = async () => {
    setError("");
    if (code.length !== 8) {
      setError("The school code has 8 letters/digits, like K7M2-QX9P.");
      return;
    }
    setJoining(true);
    try {
      let name = schoolName;
      if (!name) {
        name = (await authApi.checkSchoolCode(code)).school_name;
        setSchoolName(name);
      }
      const res = await profileApi.setSchool(code);
      // the whole app knows the school at once; the effect above then opens onboarding / Home
      await patchUser({ school_id: res.school_id, school_name: name });
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409) {
        // the school was already set (for example on another phone): just read it again
        await refreshUser();
        return;
      }
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setJoining(false);
    }
  };

  const logout = async () => {
    await signOut(); // the effect above then opens the sign-in page
  };

  if (loading || !user || user.school_id) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color="#6366f1" />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.logo}>EasyQuizzy</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.title}>Enter your school code</Text>
          <Text style={styles.body}>
            Your school (or teacher) gave you a code like K7M2-QX9P. You need it to play. You can not change your school later.
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.field}>
            <Text style={styles.label}>School code</Text>
            <TextInput
              style={[styles.input, styles.codeInput]}
              value={formatCode(code)}
              onChangeText={onChange}
              placeholder="K7M2-QX9P"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={9}
              autoFocus
            />
            {checking ? <Text style={styles.hint}>Checking the code...</Text> : null}
            {schoolName ? <Text style={styles.okText}>You are joining {schoolName}</Text> : null}
          </View>

          <TouchableOpacity style={styles.btn} onPress={join} disabled={joining || checking}>
            {joining ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Join school</Text>}
          </TouchableOpacity>

          <TouchableOpacity onPress={logout} disabled={joining} style={styles.switchBtn}>
            <Text style={styles.switchText}>Sign out ({user.email})</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  center: { alignItems: "center", justifyContent: "center" },
  scroll: { flexGrow: 1, justifyContent: "center", padding: 20 },
  header: { alignItems: "center", marginBottom: 32 },
  logo: { fontSize: 32, fontWeight: "800", color: "#6366f1" },
  card: {
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 24,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  title: { fontSize: 22, fontWeight: "700", color: "#1e293b", marginBottom: 8 },
  body: { fontSize: 14, color: "#64748b", marginBottom: 20, lineHeight: 20 },
  errorBox: {
    backgroundColor: "#fef2f2",
    borderWidth: 1,
    borderColor: "#fecaca",
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  errorText: { color: "#dc2626", fontSize: 13, fontWeight: "500" },
  field: { marginBottom: 16 },
  label: { fontSize: 13, fontWeight: "600", color: "#475569", marginBottom: 6 },
  hint: { fontSize: 12, color: "#94a3b8", marginTop: 4 },
  okText: { fontSize: 13, color: "#15803d", fontWeight: "600", marginTop: 6 },
  input: {
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: "#1e293b",
    backgroundColor: "#f8fafc",
  },
  codeInput: { fontSize: 22, letterSpacing: 4, textAlign: "center", fontWeight: "700" },
  btn: {
    backgroundColor: "#6366f1",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 8,
  },
  btnText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  switchBtn: { marginTop: 16, alignItems: "center" },
  switchText: { color: "#6366f1", fontSize: 14, fontWeight: "500" },
});