import { useRouter } from "expo-router";
import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useAuth } from "../hooks/useAuth";

// The entry screen. useAuth().route (see nextRoute in hooks/useAuth.ts) says where a person goes:
//   not signed in            -> /auth
//   signed in, no school     -> /school       (the school code screen)
//   signed in, not onboarded -> /onboarding
//   otherwise                -> /(tabs)
// A person who IS signed in (the token is on the phone) but whose server is asleep / unreachable is NOT sent to the
// login page: he sees "the server is waking up" and, if it takes too long, a "Try again" button.
export default function Index() {
  const router = useRouter();
  const { route, serverWaking, refreshUser, signOut } = useAuth();

  useEffect(() => {
    if (route === "wait" || route === "unreachable") return;
    router.replace(route as any);
  }, [route]);

  if (route === "unreachable") {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Can't reach the server</Text>
        <Text style={styles.text}>Check your internet connection. You are still signed in.</Text>
        <TouchableOpacity style={styles.btn} onPress={() => void refreshUser()}>
          <Text style={styles.btnText}>Try again</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.linkBtn} onPress={() => void signOut()}>
          <Text style={styles.linkText}>Sign out</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#6366f1" />
      {serverWaking ? (
        <Text style={styles.text}>The server is waking up. This can take up to 2 minutes, please wait...</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "#f8fafc", padding: 24 },
  title: { fontSize: 18, fontWeight: "700", color: "#1e293b", marginBottom: 8 },
  text: { fontSize: 14, color: "#64748b", textAlign: "center", marginTop: 16 },
  btn: { backgroundColor: "#6366f1", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 28, marginTop: 20 },
  btnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  linkBtn: { marginTop: 16 },
  linkText: { color: "#6366f1", fontSize: 14, fontWeight: "500" },
});