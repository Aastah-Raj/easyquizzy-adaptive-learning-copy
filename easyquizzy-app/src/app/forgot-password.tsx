import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet,
  Text, TextInput, TouchableOpacity,
  View
} from "react-native";
import { authApi } from "../lib/api";

const RESEND_SECONDS = 60;

// bcrypt (the server) only accepts passwords up to 72 BYTES
const byteLength = (s: string) => {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
};

// The server's own wording for a wrong code is very short
const friendlyCodeError = (m: string) =>
  m === "Invalid code" ? "That code is not correct. Check the email and try again." : m;

export default function ForgotPasswordScreen() {
  const router = useRouter();

  // step 1 = enter email, step 2 = enter OTP + new password
  const [step, setStep] = useState<1 | 2>(1);

  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [slow, setSlow] = useState(false);
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // counts the "Resend code" wait down, one second at a time
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  // a sleeping server needs up to ~2 minutes: after a few seconds tell the person why it takes long
  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [busy]);

  // do not navigate after the screen is gone
  useEffect(() => () => { if (redirectTimer.current) clearTimeout(redirectTimer.current); }, []);

  const sendOtp = async () => {
    setError("");
    setSuccess("");
    if (!email.trim()) {
      setError("Please enter your email");
      return;
    }
    setBusy(true);
    try {
      await authApi.forgotPassword(email.trim());
      setSuccess("OTP sent! Check your email inbox (and spam).");
      setOtp("");
      setCooldown(RESEND_SECONDS);
      setStep(2);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Something went wrong";
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  // asks for a NEW code for the same email (the server allows one per minute)
  const resendOtp = async () => {
    if (cooldown > 0 || busy) return;
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      await authApi.forgotPassword(email.trim());
      setSuccess("A new code has been sent. Check your inbox (and spam).");
      setCooldown(RESEND_SECONDS);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not send the code");
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async () => {
    setError("");
    setSuccess("");
    if (!otp.trim() || !newPassword.trim() || !confirmPassword.trim()) {
      setError("Please fill all fields");
      return;
    }
    if (otp.trim().length !== 6) {
      setError("Enter the 6-digit code from the email");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (byteLength(newPassword) > 72) {
      setError("Password is too long (maximum 72 characters)");
      return;
    }
    setBusy(true);
    try {
      await authApi.resetPassword(email.trim(), otp.trim(), newPassword);
      setSuccess("Password reset successfully! Redirecting to sign in...");
      redirectTimer.current = setTimeout(() => {
        router.replace("/auth" as any);
      }, 1500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Something went wrong";
      setError(friendlyCodeError(msg));
    } finally {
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
          <Text style={styles.tagline}>Reset your password</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.title}>
            {step === 1 ? "Forgot password?" : "Enter OTP & new password"}
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {success ? (
            <View style={styles.successBox}>
              <Text style={styles.successText}>{success}</Text>
            </View>
          ) : null}

          {busy && slow ? (
            <View style={styles.successBox}>
              <Text style={styles.successText}>
                The server is waking up. This can take up to 2 minutes, please wait...
              </Text>
            </View>
          ) : null}

          {step === 1 ? (
            <>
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

              <TouchableOpacity style={styles.btn} onPress={sendOtp} disabled={busy}>
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.btnText}>Send OTP</Text>
                )}
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.field}>
                <Text style={styles.label}>OTP</Text>
                <TextInput
                  style={styles.input}
                  value={otp}
                  onChangeText={(t: string) => setOtp(t.replace(/[^0-9]/g, "").slice(0, 6))}
                  placeholder="6-digit code"
                  keyboardType="number-pad"
                  maxLength={6}
                />
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>New Password</Text>
                <TextInput
                  style={styles.input}
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="••••••••"
                  secureTextEntry
                />
                <Text style={styles.hint}>8 to 72 characters</Text>
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>Confirm New Password</Text>
                <TextInput
                  style={styles.input}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="••••••••"
                  secureTextEntry
                />
              </View>

              <TouchableOpacity style={styles.btn} onPress={resetPassword} disabled={busy}>
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.btnText}>Reset Password</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={resendOtp}
                disabled={busy || cooldown > 0}
                style={styles.switchBtn}
              >
                <Text style={[styles.switchText, cooldown > 0 && styles.disabledText]}>
                  {cooldown > 0 ? `Resend code in ${cooldown}s` : "Didn't get the code? Resend"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => { setStep(1); setError(""); setSuccess(""); }}
                style={styles.switchBtn}
              >
                <Text style={styles.switchText}>Use a different email</Text>
              </TouchableOpacity>
            </>
          )}

          <TouchableOpacity
            onPress={() => router.replace("/auth" as any)}
            style={styles.switchBtn}
          >
            <Text style={styles.switchText}>Back to Sign in</Text>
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
  successBox: {
    backgroundColor: "#f0fdf4",
    borderWidth: 1,
    borderColor: "#bbf7d0",
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  successText: { color: "#16a34a", fontSize: 13, fontWeight: "500" },
  field: { marginBottom: 16 },
  label: { fontSize: 13, fontWeight: "600", color: "#475569", marginBottom: 6 },
  hint: { fontSize: 12, color: "#94a3b8", marginTop: 4 },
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
  disabledText: { color: "#94a3b8" },
});