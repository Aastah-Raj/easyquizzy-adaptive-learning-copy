import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from "@react-native-google-signin/google-signin";
import { useRouter } from "expo-router";
import { Eye, EyeOff } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet,
  Text, TextInput, TouchableOpacity,
  View
} from "react-native";
import { patchUser } from "../hooks/useAuth";
import { authApi, isVerificationRequired, saveSession } from "../lib/api";

// "Continue with Google" is hidden for now (the code below is still here, nothing was deleted).
// Set this to true to show the Google button again.
const SHOW_GOOGLE_SIGNIN = false;

// Native Google sign-in (needs a development / production build, it does NOT run in Expo Go).
// webClientId = the WEB client ID from Google Cloud; it is also what the server (GOOGLE_CLIENT_ID) expects.
const GOOGLE_WEB_CLIENT_ID = "775888910291-gaombves3j9c2c3is65vmoaf5b3ks0oe.apps.googleusercontent.com";
GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
const RESEND_SECONDS = 60;
const PHONE_RESEND_SECONDS = 30;

// ─── School code helpers ──────────────────────────────────
// The code is 8 letters/digits, shown as K7M2-QX9P. Dashes, spaces and small letters are ignored.
const normalizeCode = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");
const formatCode = (n: string) => (n.length > 4 ? `${n.slice(0, 4)}-${n.slice(4)}` : n);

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

export default function AuthScreen() {
  const router = useRouter();
  // "verify" = the person must type the 6-digit code that was emailed to them
  const [mode, setMode] = useState<"signin" | "signup" | "verify">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false); // eye icon: show / hide the password
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [slow, setSlow] = useState(false);
  // Phone number (signup only): collected, but NEVER required to be unique - only the email is.
  // Verified with an SMS OTP (MSG91) before the account is actually created, same gate email verification
  // already goes through, just as a step earlier in signup.
  const [phone, setPhone] = useState("");
  const [phoneOtpSent, setPhoneOtpSent] = useState(false);
  const [phoneOtp, setPhoneOtp] = useState("");
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [phoneCooldown, setPhoneCooldown] = useState(0);
  // school code (signup only, optional)
  const [schoolCode, setSchoolCode] = useState("");      // normalized: letters/digits only, up to 8
  const [schoolName, setSchoolName] = useState("");      // filled when the server says the code is valid
  const [schoolChecking, setSchoolChecking] = useState(false);
  const [schoolError, setSchoolError] = useState("");
  const latestCode = useRef("");                         // so a slow answer for an OLD code is ignored

  // counts the "Resend code" wait down, one second at a time
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (phoneCooldown <= 0) return;
    const t = setTimeout(() => setPhoneCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [phoneCooldown]);

  // a sleeping server needs up to ~2 minutes: after a few seconds tell the person why it takes long
  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [busy]);

  // Asks the server whether the code is a real, active school. Returns true if it is.
  const checkSchool = async (c: string): Promise<boolean> => {
    setSchoolChecking(true);
    setSchoolError("");
    setSchoolName("");
    try {
      const res = await authApi.checkSchoolCode(c);
      if (latestCode.current !== c) return false; // the person already changed the code
      setSchoolName(res.school_name);
      return true;
    } catch (err: unknown) {
      if (latestCode.current === c) {
        // a 429 says "Too many attempts. Please try again in N minutes." - shown as it is
        setSchoolError(err instanceof Error ? err.message : "Could not check the code");
      }
      return false;
    } finally {
      if (latestCode.current === c) setSchoolChecking(false);
    }
  };

  const onSchoolCode = (t: string) => {
    const n = normalizeCode(t).slice(0, 8);
    latestCode.current = n;
    setSchoolCode(n);
    setSchoolName("");
    setSchoolError("");
    setSchoolChecking(false);
    if (n.length === 8) void checkSchool(n);
  };

  // Saves the login and opens Home.
  // A token is saved ONLY if the answer really has one (saveSession), never for { verification_required: true }.
  // CHANGED: a school is optional and the onboarding step (exams, look) is gone, so EVERYBODY goes straight to Home.
  // (Before, a student without a school was sent to /school, and a not-onboarded one to /onboarding.)
  const finishLogin = async (data: any) => {
    if (isVerificationRequired(data) || !(await saveSession(data))) {
      throw new Error("Sign-in did not finish. Please try again.");
    }
    await patchUser({}); // the whole app sees the new user at once
    router.replace("/(tabs)" as any);
  };

  // signup / signin answer { verification_required: true } until the email is verified
  const goToVerify = (data: any) => {
    setEmail(data.email || email.trim());
    setCode("");
    setError("");
    setInfo("We sent a 6-digit code to your email. Enter it below.");
    setCooldown(RESEND_SECONDS);
    setMode("verify");
  };

  // Phone OTP is the one thing that can be resent/retried without touching email+password, so its own
  // helper sends the SMS and starts the resend cooldown; the OTP step's render below calls it directly.
  const sendPhoneCode = async () => {
    setBusy(true);
    try {
      await authApi.sendPhoneOtp(phone.trim());
      setPhoneOtpSent(true);
      setPhoneCooldown(PHONE_RESEND_SECONDS);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not send the code");
    } finally {
      setBusy(false);
    }
  };

  const resendPhoneCode = async () => {
    if (phoneCooldown > 0 || busy) return;
    setError("");
    setInfo("");
    await sendPhoneCode();
  };

  // The actual account creation, called once the phone has passed its OTP check.
  const doSignup = async () => {
    setBusy(true);
    try {
      // a WRONG school code would make the server refuse the signup, so the code is checked first
      if (schoolCode && !schoolName) {
        const ok = await checkSchool(schoolCode);
        if (!ok) {
          setError("Please enter a valid school code, or leave it empty.");
          return;
        }
      }
      const data = await authApi.signup(email.trim(), password, name.trim(), schoolCode || undefined, phone.trim());
      if (isVerificationRequired(data)) {
        goToVerify(data);
        return;
      }
      await finishLogin(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const verifyPhoneCode = async () => {
    setError("");
    if (!phoneOtp.trim() || phoneOtp.trim().length < 4) {
      setError("Enter the code texted to your phone");
      return;
    }
    setBusy(true);
    try {
      await authApi.verifyPhoneOtp(phone.trim(), phoneOtp.trim());
      setPhoneVerified(true);
      await doSignup();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not verify the code");
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setError("");
    setInfo("");

    // mid phone-OTP step: this button verifies the code (and, on success, goes straight into doSignup)
    if (needsPhoneVerify) {
      await verifyPhoneCode();
      return;
    }

    if (!email.trim() || !password.trim()) {
      setError("Email and password are required");
      return;
    }
    if (mode === "signup" && !name.trim()) {
      setError("Please enter your name");
      return;
    }
    if (mode === "signup" && !phone.trim()) {
      setError("Please enter your mobile number");
      return;
    }
    if (mode === "signup" && !/^\d{10}$/.test(phone.trim())) {
      setError("Enter a valid 10-digit mobile number");
      return;
    }
    if (mode === "signup" && password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (mode === "signup" && byteLength(password) > 72) {
      setError("Password is too long (maximum 72 characters)");
      return;
    }
    if (mode === "signup" && schoolCode && schoolCode.length !== 8) {
      setError("The school code has 8 letters/digits, like K7M2-QX9P. You can also leave it empty and add it later.");
      return;
    }

    if (mode === "signin") {
      setBusy(true);
      try {
        const data = await authApi.signin(email.trim(), password);
        if (isVerificationRequired(data)) {
          goToVerify(data);
          return;
        }
        await finishLogin(data);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Something went wrong");
      } finally {
        setBusy(false);
      }
      return;
    }

    // signup: the phone must be verified by SMS OTP before the account is created
    if (!phoneVerified) {
      await sendPhoneCode();
      return;
    }
    await doSignup();
  };

  const verify = async () => {
    setError("");
    if (code.trim().length !== 6) {
      setError("Enter the 6-digit code from the email");
      return;
    }
    setBusy(true);
    try {
      const data = await authApi.verifyEmail(email.trim(), code.trim());
      await finishLogin(data);
    } catch (err: unknown) {
      setError(friendlyCodeError(err instanceof Error ? err.message : "Something went wrong"));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (cooldown > 0) return;
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await authApi.resendVerification(email.trim());
      setInfo("A new code has been sent. Check your inbox (and spam).");
      setCooldown(RESEND_SECONDS);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not send the code");
    } finally {
      setBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      // forget the last Google account so the person can pick an account every time
      try { await GoogleSignin.signOut(); } catch {}
      const response = await GoogleSignin.signIn();
      if (!isSuccessResponse(response)) return; // the person closed the Google window
      const idToken = response.data.idToken;
      if (!idToken) {
        setError("Google sign-in failed. Please try again.");
        return;
      }
      const data = await authApi.googleSignIn(idToken);
      await finishLogin(data); // a new Google student has no school: that is fine, finishLogin opens Home
    } catch (err: unknown) {
      if (isErrorWithCode(err)) {
        if (err.code === statusCodes.SIGN_IN_CANCELLED || err.code === statusCodes.IN_PROGRESS) return;
        if (err.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
          setError("Google Play services are not available on this phone.");
          return;
        }
        setError("Google sign-in failed. Please try again.");
        return;
      }
      setError(err instanceof Error ? err.message : "Google sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  const isVerify = mode === "verify";
  const needsPhoneVerify = mode === "signup" && phoneOtpSent && !phoneVerified;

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
            {isVerify ? "Verify your email"
              : needsPhoneVerify ? "Verify your phone"
              : mode === "signin" ? "Welcome back!" : "Create your account"}
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {info ? (
            <View style={styles.infoBox}>
              <Text style={styles.infoText}>{info}</Text>
            </View>
          ) : null}

          {busy && slow ? (
            <View style={styles.infoBox}>
              <Text style={styles.infoText}>
                The server is waking up. This can take up to 2 minutes, please wait...
              </Text>
            </View>
          ) : null}

          {isVerify ? (
            <>
              <Text style={styles.verifyHint}>Code sent to {email}</Text>
              <View style={styles.field}>
                <Text style={styles.label}>6-digit code</Text>
                <TextInput
                  style={[styles.input, styles.codeInput]}
                  value={code}
                  onChangeText={(t: string) => setCode(t.replace(/[^0-9]/g, "").slice(0, 6))}
                  placeholder="------" placeholderTextColor="#cbd5e1"
                  keyboardType="number-pad"
                  maxLength={6}
                  autoFocus
                />
              </View>

              <TouchableOpacity style={styles.btn} onPress={verify} disabled={busy}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Verify</Text>}
              </TouchableOpacity>

              <TouchableOpacity onPress={resend} disabled={busy || cooldown > 0} style={styles.switchBtn}>
                <Text style={[styles.switchText, cooldown > 0 && styles.disabledText]}>
                  {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  setMode("signin"); setCode(""); setError(""); setInfo("");
                  setPhoneOtpSent(false); setPhoneOtp(""); setPhoneVerified(false); setPhoneCooldown(0);
                }}
                style={styles.switchBtn}
              >
                <Text style={styles.switchText}>Back to sign in</Text>
              </TouchableOpacity>
            </>
          ) : needsPhoneVerify ? (
            <>
              <Text style={styles.verifyHint}>We texted a code to +91 {phone}</Text>
              <View style={styles.field}>
                <Text style={styles.label}>Mobile verification code</Text>
                <TextInput
                  style={[styles.input, styles.codeInput]}
                  value={phoneOtp}
                  onChangeText={(t: string) => setPhoneOtp(t.replace(/[^0-9]/g, "").slice(0, 6))}
                  placeholder="------" placeholderTextColor="#cbd5e1"
                  keyboardType="number-pad"
                  maxLength={6}
                  autoFocus
                />
              </View>

              <TouchableOpacity style={styles.btn} onPress={submit} disabled={busy}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Verify number</Text>}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => { setPhoneOtpSent(false); setPhoneOtp(""); setPhoneCooldown(0); setError(""); }}
                disabled={busy}
                style={styles.switchBtn}
              >
                <Text style={styles.switchText}>Wrong number? Go back</Text>
              </TouchableOpacity>

              <TouchableOpacity onPress={resendPhoneCode} disabled={busy || phoneCooldown > 0} style={styles.switchBtn}>
                <Text style={[styles.switchText, phoneCooldown > 0 && styles.disabledText]}>
                  {phoneCooldown > 0 ? `Resend code in ${phoneCooldown}s` : "Resend code"}
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              {mode === "signup" && (
                <View style={styles.field}>
                  <Text style={styles.label}>Name</Text>
                  <TextInput
                    style={styles.input}
                    value={name}
                    onChangeText={setName}
                    placeholder="Your name" placeholderTextColor="#cbd5e1"
                    autoCapitalize="words"
                  />
                </View>
              )}

              {mode === "signup" && (
                <View style={styles.field}>
                  <Text style={styles.label}>Mobile number</Text>
                  <View style={styles.phoneRow}>
                    <Text style={styles.phonePrefix}>+91</Text>
                    <TextInput
                      style={[styles.input, styles.phoneInput]}
                      value={phone}
                      onChangeText={(t: string) => setPhone(t.replace(/[^0-9]/g, "").slice(0, 10))}
                      placeholder="98765 43210" placeholderTextColor="#cbd5e1"
                      keyboardType="number-pad"
                      maxLength={10}
                    />
                  </View>
                  <Text style={styles.hint}>We'll text you a code to verify this number.</Text>
                </View>
              )}

              <View style={styles.field}>
                <Text style={styles.label}>Email</Text>
                <TextInput
                  style={styles.input}
                  value={email}
                  onChangeText={setEmail}
                  placeholder="email@example.com" placeholderTextColor="#cbd5e1"
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>Password</Text>
                {/* The eye icon on the right shows / hides the password */}
                <View style={styles.passwordWrap}>
                  <TextInput
                    style={[styles.input, styles.passwordInput]}
                    value={password}
                    onChangeText={setPassword}
                    placeholder="••••••••" placeholderTextColor="#cbd5e1"
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity
                    style={styles.eyeBtn}
                    onPress={() => setShowPassword((v) => !v)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff size={20} color="#64748b" /> : <Eye size={20} color="#64748b" />}
                  </TouchableOpacity>
                </View>
                {mode === "signup" && <Text style={styles.hint}>8 to 72 characters</Text>}
              </View>

              {mode === "signup" && (
                <View style={styles.field}>
                  <Text style={styles.label}>
                    School code <Text style={styles.optional}>(optional)</Text>
                  </Text>
                  <TextInput
                    style={[styles.input, styles.schoolInput]}
                    value={formatCode(schoolCode)}
                    onChangeText={onSchoolCode}
                    placeholder="K7M2-QX9P" placeholderTextColor="#cbd5e1"
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={9}
                  />
                  {schoolChecking ? <Text style={styles.hint}>Checking the code...</Text> : null}
                  {schoolName ? <Text style={styles.okText}>You are joining {schoolName}</Text> : null}
                  {schoolError ? <Text style={styles.fieldError}>{schoolError}</Text> : null}
                  {!schoolCode ? (
                    <Text style={styles.hint}>Your school or teacher gives you this code. You can also add it later.</Text>
                  ) : null}
                </View>
              )}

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
                    {mode === "signin" ? "Sign in" : "Continue"}
                  </Text>
                )}
              </TouchableOpacity>

              {/* Google sign-in: hidden while SHOW_GOOGLE_SIGNIN is false (the "OR" line goes with it) */}
              {SHOW_GOOGLE_SIGNIN ? (
                <>
                  <View style={styles.dividerRow}>
                    <View style={styles.dividerLine} />
                    <Text style={styles.dividerText}>OR</Text>
                    <View style={styles.dividerLine} />
                  </View>

                  <TouchableOpacity style={styles.googleBtn} onPress={signInWithGoogle} disabled={busy}>
                    <Text style={styles.googleBtnText}>Continue with Google</Text>
                  </TouchableOpacity>
                </>
              ) : null}

              <TouchableOpacity
                onPress={() => {
                  setMode(mode === "signin" ? "signup" : "signin"); setError(""); setInfo("");
                  setPhoneOtpSent(false); setPhoneOtp(""); setPhoneVerified(false); setPhoneCooldown(0);
                }}
                style={styles.switchBtn}
              >
                <Text style={styles.switchText}>
                  {mode === "signin"
                    ? "Don't have an account? Sign up"
                    : "Already have an account? Sign in"}
                </Text>
              </TouchableOpacity>
            </>
          )}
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
  infoBox: {
    backgroundColor: "#eef2ff",
    borderWidth: 1,
    borderColor: "#c7d2fe",
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  infoText: { color: "#4338ca", fontSize: 13, fontWeight: "500" },
  verifyHint: { fontSize: 13, color: "#64748b", marginBottom: 12 },
  field: { marginBottom: 16 },
  label: { fontSize: 13, fontWeight: "600", color: "#475569", marginBottom: 6 },
  optional: { fontWeight: "400", color: "#94a3b8" },
  hint: { fontSize: 12, color: "#94a3b8", marginTop: 4 },
  okText: { fontSize: 13, color: "#15803d", fontWeight: "600", marginTop: 6 },
  fieldError: { fontSize: 12, color: "#dc2626", marginTop: 6 },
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
  // password field with the eye icon inside on the right
  passwordWrap: { position: "relative", justifyContent: "center" },
  passwordInput: { paddingRight: 46 },
  eyeBtn: { position: "absolute", right: 14, top: 0, bottom: 0, justifyContent: "center" },
  phoneRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  phonePrefix: { fontSize: 15, fontWeight: "700", color: "#475569" },
  phoneInput: { flex: 1 },
  schoolInput: { letterSpacing: 2, fontWeight: "600" },
  codeInput: { fontSize: 24, letterSpacing: 8, textAlign: "center", fontWeight: "700" },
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
  switchBtn: { marginTop: 16, alignItems: "center" },
  switchText: { color: "#6366f1", fontSize: 14, fontWeight: "500" },
  disabledText: { color: "#94a3b8" },
});