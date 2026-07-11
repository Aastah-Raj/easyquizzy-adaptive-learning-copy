import * as WebBrowser from "expo-web-browser";
import { useRouter } from "expo-router";
import { useState } from "react";
import {
    ActivityIndicator,
    KeyboardAvoidingView, Platform, ScrollView,
    StyleSheet,
    Text, TextInput, TouchableOpacity,
    View
} from "react-native";
import { authApi, setToken, setUser } from "../lib/api";

WebBrowser.maybeCompleteAuthSession();

const GOOGLE_CLIENT_ID = "775888910291-gaombves3j9c2c3is65vmoaf5b3ks0oe.apps.googleusercontent.com";
const REDIRECT_URI = "https://auth.expo.io/@futureprofiling12/easyquizzy-app";

export default function AuthScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setError("");
    if (!email.trim() || !password.trim()) {
      setError("Email and password are required");
      return;
    }
    if (mode === "signup" && !name.trim()) {
      setError("Please enter your name");
      return;
    }
    setBusy(true);
    try {
      let data;
      if (mode === "signin") {
        data = await authApi.signin(email.trim(), password);
      } else {
        data = await authApi.signup(email.trim(), password, name.trim());
      }
      await setToken(data.access_token);
      await setUser(data.user);

      if (!data.user?.onboarded) {
        router.replace("/onboarding" as any);
      } else {
        router.replace("/(tabs)" as any);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Something went wrong";
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const continueAsGuest = async () => {
    setError("");
    setBusy(true);
    try {
      const data = await authApi.guest();
      await setToken(data.access_token);
      await setUser(data.user);
      router.replace("/(tabs)" as any);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Guest login failed";
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    setError("");
    setBusy(true);
    try {
      const authUrl =
        `https://accounts.google.com/o/oauth2/v2/auth` +
        `?client_id=${GOOGLE_CLIENT_ID}` +
        `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
        `&response_type=code` +
        `&scope=${encodeURIComponent("openid email profile")}` +
        `&access_type=offline` +
        `&prompt=select_account`;

      const result = await WebBrowser.openAuthSessionAsync(authUrl, REDIRECT_URI);

      if (result.type === "success" && result.url) {
        const codeMatch = result.url.match(/[?&]code=([^&]+)/);
        const code = codeMatch ? decodeURIComponent(codeMatch[1]) : null;

        if (!code) {
          setError("Google sign-in failed. Please try again.");
          setBusy(false);
          return;
        }

        const data = await authApi.googleSignIn(code, REDIRECT_URI);
        await setToken(data.access_token);
        await setUser(data.user);

        if (!data.user?.onboarded) {
          router.replace("/onboarding" as any);
        } else {
          router.replace("/(tabs)" as any);
        }
      } else {
        setBusy(false);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Google sign-in failed";
      setError(msg);
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.logo}>EasyQuizzy</Text>
          <Text style={styles.tagline}>Master any exam with adaptive AI quizzes.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.title}>
            {mode === "signin" ? "Welcome back!" : "Create your account"}
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {mode === "signup" && (
            <View style={styles.field}>
              <Text style={styles.label}>Name</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="Your name"
                autoCapitalize="words"
              />
            </View>
          )}

          <View style={styles.field}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              placeholder="email@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Password</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              secureTextEntry
            />
          </View>

          {mode === "signin" && (
            <TouchableOpacity
              onPress={() => router.push("/forgot-password" as any)}
              style={styles.forgotBtn}
            >
              <Text style={styles.forgotText}>Forgot password?</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity style={styles.btn} onPress={submit} disabled={busy}>
            {busy ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.btnText}>
                {mode === "signin" ? "Sign in" : "Create account"}
              </Text>
            )}
          </TouchableOpacity>

          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>OR</Text>
            <View style={styles.dividerLine} />
          </View>

          <TouchableOpacity style={styles.googleBtn} onPress={signInWithGoogle} disabled={busy}>
            <Text style={styles.googleBtnText}>Continue with Google</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.guestBtn} onPress={continueAsGuest} disabled={busy}>
            <Text style={styles.guestText}>Continue as guest</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); }}
            style={styles.switchBtn}
          >
            <Text style={styles.switchText}>
              {mode === "signin"
                ? "Don't have an account? Sign up"
                : "Already have an account? Sign in"}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  scroll: { flexGrow: 1, justifyContent: "center", padding: 20 },
  header: { alignItems: "center", marginBottom: 32 },
  logo: { fontSize: 32, fontWeight: "800", color: "#6366f1" },
  tagline: { fontSize: 14, color: "#64748b", marginTop: 6, textAlign: "center" },
  card: {
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 24,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  title: { fontSize: 22, fontWeight: "700", color: "#1e293b", marginBottom: 20 },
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
  forgotBtn: { alignItems: "flex-end", marginBottom: 8, marginTop: -8 },
  forgotText: { color: "#6366f1", fontSize: 13, fontWeight: "600" },
  btn: {
    backgroundColor: "#6366f1",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 8,
  },
  btnText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  dividerRow: { flexDirection: "row", alignItems: "center", marginVertical: 16 },
  dividerLine: { flex: 1, height: 1, backgroundColor: "#e2e8f0" },
  dividerText: { marginHorizontal: 10, color: "#94a3b8", fontSize: 12, fontWeight: "600" },
  googleBtn: {
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    backgroundColor: "#fff",
  },
  googleBtnText: { color: "#1e293b", fontSize: 15, fontWeight: "700" },
  guestBtn: {
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 10,
  },
  guestText: { color: "#64748b", fontSize: 15, fontWeight: "600" },
  switchBtn: { marginTop: 16, alignItems: "center" },
  switchText: { color: "#6366f1", fontSize: 14, fontWeight: "500" },
});