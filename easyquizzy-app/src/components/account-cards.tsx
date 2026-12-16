// The account cards of the Settings screen: name, school, email and phone.
// (They used to sit in profile.tsx; the code is the same, it only moved here.)
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { patchUser, useAuth } from '../hooks/useAuth';
import { authApi, profileApi } from '../lib/api';

// ---- School: shows the school, and adds / changes it with the school's join code ----
const normalizeCode = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
const formatCode = (n: string) => (n.length > 4 ? `${n.slice(0, 4)}-${n.slice(4)}` : n);

export function SchoolCard({ schoolName, hasSchool }: { schoolName: string | null; hasSchool: boolean }) {
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState('');                 // normalized: 8 letters/digits
  const [newName, setNewName] = useState('');           // the school this code belongs to (after the check)
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef('');

  function close() {
    setEditing(false);
    setCode('');
    setNewName('');
    setError('');
    setChecking(false);
    latest.current = '';
  }

  async function check(c: string) {
    setChecking(true);
    setError('');
    setNewName('');
    try {
      const res = await authApi.checkSchoolCode(c);
      if (latest.current === c) setNewName(res.school_name);
    } catch (err: any) {
      // 400 = not a valid code, 429 = too many wrong codes
      if (latest.current === c) setError(err?.message ?? 'Could not check the code');
    } finally {
      if (latest.current === c) setChecking(false);
    }
  }

  function onChange(t: string) {
    const n = normalizeCode(t).slice(0, 8);
    latest.current = n;
    setCode(n);
    setNewName('');
    setError('');
    setChecking(false);
    if (n.length === 8) void check(n);
  }

  async function save() {
    setError('');
    if (code.length !== 8) {
      setError('The school code has 8 letters/digits, like K7M2-QX9P.');
      return;
    }
    setSaving(true);
    try {
      let name = newName;
      if (!name) name = (await authApi.checkSchoolCode(code)).school_name;
      const res = await profileApi.setSchool(code);
      await patchUser({ school_id: res.school_id, school_name: res.school_name ?? name });
      close();
      Alert.alert('Done', res.changed === false ? 'That is already your school.' : `Your school is now ${res.school_name ?? name}.`);
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.schoolCard}>
      <Text style={styles.schoolLabel}>Your school</Text>
      <Text style={styles.schoolName}>{hasSchool ? (schoolName ?? 'School') : 'No school yet'}</Text>
      {!editing ? (
        <>
          <Text style={styles.schoolNote}>
            {hasSchool ? 'You can move to another school with its school code.' : 'A school is optional. Add it to get your own school\'s English quiz.'}
          </Text>
          <TouchableOpacity style={styles.schoolBtn} onPress={() => setEditing(true)}>
            <Text style={styles.schoolBtnText}>{hasSchool ? 'Change school' : 'Add school'}</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <Text style={styles.schoolNote}>Type the school code your school gave you.</Text>
          <TextInput
            style={styles.schoolCodeInput}
            value={formatCode(code)}
            onChangeText={onChange}
            placeholder="K7M2-QX9P"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={9}
          />
          {checking ? <Text style={styles.schoolHint}>Checking the code...</Text> : null}
          {newName ? <Text style={styles.schoolOk}>This code is for {newName}</Text> : null}
          {error ? <Text style={styles.schoolError}>{error}</Text> : null}
          <View style={styles.schoolRow}>
            <TouchableOpacity style={[styles.schoolBtn, styles.schoolBtnGhost]} onPress={close} disabled={saving}>
              <Text style={styles.schoolBtnGhostText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.schoolBtn, (saving || checking) && styles.schoolBtnOff]} onPress={save} disabled={saving || checking}>
              <Text style={styles.schoolBtnText}>{saving ? 'Saving...' : 'Save school'}</Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
  );
}

// ---- Email: shows the email, and changes it with a 6-digit code mailed to the NEW address ----
export function EmailCard({ email }: { email: string }) {
  const [step, setStep] = useState<'view' | 'enter' | 'code'>('view');
  const [newEmail, setNewEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  function close() {
    setStep('view');
    setNewEmail('');
    setCode('');
    setError('');
    setInfo('');
    setBusy(false);
  }

  async function sendCode() {
    setError('');
    setInfo('');
    const e = newEmail.trim();
    if (!e) {
      setError('Enter your new email address.');
      return;
    }
    setBusy(true);
    try {
      await profileApi.sendEmailCode(e);
      setCode('');
      setStep('code');
      setInfo(`We sent a 6-digit code to ${e}. Check your inbox (and spam).`);
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setError('');
    if (code.length !== 6) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    setBusy(true);
    try {
      const res = await profileApi.confirmEmail(newEmail.trim(), code);
      await patchUser({ email: res.email });
      close();
      Alert.alert('Done', `Your email is now ${res.email}. Use it the next time you sign in.`);
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.schoolCard}>
      <Text style={styles.schoolLabel}>Your email</Text>
      <Text style={styles.schoolName}>{email || '-'}</Text>
      {step === 'view' ? (
        <>
          <Text style={styles.schoolNote}>You can change it. We will send a code to the new email to check it is yours.</Text>
          <TouchableOpacity style={styles.schoolBtn} onPress={() => setStep('enter')}>
            <Text style={styles.schoolBtnText}>Change email</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          {step === 'enter' ? (
            <>
              <Text style={styles.schoolNote}>Type your new email address.</Text>
              <TextInput
                style={styles.fieldInput}
                value={newEmail}
                onChangeText={(t) => { setNewEmail(t); setError(''); }}
                placeholder="new-email@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </>
          ) : (
            <>
              {info ? <Text style={styles.schoolNote}>{info}</Text> : null}
              <TextInput
                style={styles.schoolCodeInput}
                value={code}
                onChangeText={(t) => { setCode(t.replace(/[^0-9]/g, '').slice(0, 6)); setError(''); }}
                placeholder="------"
                keyboardType="number-pad"
                maxLength={6}
              />
            </>
          )}
          {error ? <Text style={styles.schoolError}>{error}</Text> : null}
          <View style={styles.schoolRow}>
            <TouchableOpacity style={[styles.schoolBtn, styles.schoolBtnGhost]} onPress={step === 'code' ? () => { setStep('enter'); setError(''); setInfo(''); } : close} disabled={busy}>
              <Text style={styles.schoolBtnGhostText}>{step === 'code' ? 'Back' : 'Cancel'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.schoolBtn, busy && styles.schoolBtnOff]} onPress={step === 'enter' ? sendCode : confirm} disabled={busy}>
              <Text style={styles.schoolBtnText}>{busy ? 'Please wait...' : step === 'enter' ? 'Send code' : 'Confirm'}</Text>
            </TouchableOpacity>
          </View>
          {step === 'enter' ? null : (
            <TouchableOpacity onPress={close} disabled={busy} style={styles.cancelLink}>
              <Text style={styles.cancelLinkText}>Cancel</Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
}

// ---- Phone: shows the number (or "Add phone"), and changes it with an SMS code ----
// The number is saved with a leading +91 (India). It is the same SMS check the signup screen uses.
function showPhone(p: string): string {
  const d = p.replace(/\D/g, '');
  return d.length === 12 && d.startsWith('91') ? `+91 ${d.slice(2, 7)} ${d.slice(7)}` : p;
}

export function PhoneCard() {
  const [phone, setPhone] = useState<string | null>(null);   // the saved number (+91...), null = none yet
  useEffect(() => {
    profileApi.get().then((p: any) => setPhone(p?.phone ?? null)).catch(() => {});
  }, []);
  const [step, setStep] = useState<'view' | 'enter' | 'code'>('view');
  const [digits, setDigits] = useState('');              // the 10 digits the student typed
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function close() {
    setStep('view');
    setDigits('');
    setOtp('');
    setError('');
    setBusy(false);
  }

  async function sendCode() {
    setError('');
    if (!/^\d{10}$/.test(digits)) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    setBusy(true);
    try {
      await authApi.sendPhoneOtp(digits);
      setOtp('');
      setStep('code');
    } catch (err: any) {
      setError(err?.message ?? 'Could not send the code');
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setError('');
    if (otp.length < 4) {
      setError('Enter the code we texted to your phone.');
      return;
    }
    setBusy(true);
    try {
      await authApi.verifyPhoneOtp(digits, otp);
      const res = await profileApi.setPhone(digits);
      setPhone(res.phone);
      close();
      Alert.alert('Done', 'Your phone number is saved.');
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.schoolCard}>
      <Text style={styles.schoolLabel}>Your phone</Text>
      <Text style={styles.schoolName}>{phone ? showPhone(phone) : 'No phone yet'}</Text>
      {step === 'view' ? (
        <>
          <Text style={styles.schoolNote}>
            {phone ? 'You can change it. We will text a code to the new number.' : 'Add your mobile number. We will text a code to check it.'}
          </Text>
          <TouchableOpacity style={styles.schoolBtn} onPress={() => setStep('enter')}>
            <Text style={styles.schoolBtnText}>{phone ? 'Change phone' : 'Add phone'}</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          {step === 'enter' ? (
            <>
              <Text style={styles.schoolNote}>Type your 10-digit mobile number (India, +91).</Text>
              <TextInput
                style={styles.fieldInput}
                value={digits}
                onChangeText={(t) => { setDigits(t.replace(/[^0-9]/g, '').slice(0, 10)); setError(''); }}
                placeholder="98765 43210"
                keyboardType="number-pad"
                maxLength={10}
              />
            </>
          ) : (
            <>
              <Text style={styles.schoolNote}>We texted a code to +91 {digits}.</Text>
              <TextInput
                style={styles.schoolCodeInput}
                value={otp}
                onChangeText={(t) => { setOtp(t.replace(/[^0-9]/g, '').slice(0, 6)); setError(''); }}
                placeholder="------"
                keyboardType="number-pad"
                maxLength={6}
              />
            </>
          )}
          {error ? <Text style={styles.schoolError}>{error}</Text> : null}
          <View style={styles.schoolRow}>
            <TouchableOpacity style={[styles.schoolBtn, styles.schoolBtnGhost]} onPress={step === 'code' ? () => { setStep('enter'); setError(''); } : close} disabled={busy}>
              <Text style={styles.schoolBtnGhostText}>{step === 'code' ? 'Back' : 'Cancel'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.schoolBtn, busy && styles.schoolBtnOff]} onPress={step === 'enter' ? sendCode : confirm} disabled={busy}>
              <Text style={styles.schoolBtnText}>{busy ? 'Please wait...' : step === 'enter' ? 'Send code' : 'Verify & save'}</Text>
            </TouchableOpacity>
          </View>
          {step === 'enter' ? null : (
            <TouchableOpacity onPress={close} disabled={busy} style={styles.cancelLink}>
              <Text style={styles.cancelLinkText}>Cancel</Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
}


// ---- Name: the display name (shown as the heading of Profile and on the leaderboard) ----
export function NameCard() {
  const { user } = useAuth();
  const [name, setName] = useState(user?.display_name ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(user?.display_name ?? ''); }, [user?.display_name]);

  async function save() {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) {
      Alert.alert('Name', 'Please enter your name.');
      return;
    }
    setBusy(true);
    try {
      await profileApi.update(clean);
      await patchUser({ display_name: clean });     // the heading of Profile changes at once
      Alert.alert('Saved!', 'Your name is updated.');
    } catch (err: any) {
      Alert.alert('Error', err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.schoolCard}>
      <Text style={styles.schoolLabel}>Your name</Text>
      <TextInput style={styles.fieldInput} value={name} onChangeText={setName} placeholder="Your name" />
      <TouchableOpacity style={[styles.schoolBtn, { marginTop: 10 }, busy && styles.schoolBtnOff]} disabled={busy} onPress={save}>
        <Text style={styles.schoolBtnText}>{busy ? 'Saving...' : 'Save name'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  schoolCard: { backgroundColor: '#eef2ff', borderWidth: 1, borderColor: '#c7d2fe', borderRadius: 14, padding: 14, marginBottom: 16 },
  schoolLabel: { fontSize: 11, fontWeight: '700', color: '#6366f1', marginBottom: 2 },
  schoolName: { fontSize: 16, fontWeight: '700', color: '#1e293b' },
  schoolNote: { fontSize: 12, color: '#64748b', marginTop: 4, marginBottom: 10 },
  schoolBtn: { backgroundColor: '#6366f1', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 18, alignSelf: 'flex-start' },
  schoolBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  schoolBtnOff: { backgroundColor: '#c7d2fe' },
  schoolBtnGhost: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#c7d2fe' },
  schoolBtnGhostText: { color: '#6366f1', fontWeight: '700', fontSize: 13 },
  schoolRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  schoolCodeInput: { borderWidth: 1.5, borderColor: '#c7d2fe', backgroundColor: '#fff', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, fontSize: 20, letterSpacing: 3, textAlign: 'center', fontWeight: '700', color: '#1e293b' },
  schoolHint: { fontSize: 12, color: '#94a3b8', marginTop: 6 },
  schoolOk: { fontSize: 13, color: '#15803d', fontWeight: '600', marginTop: 6 },
  schoolError: { fontSize: 12, color: '#dc2626', fontWeight: '600', marginTop: 6 },
  fieldInput: { borderWidth: 1.5, borderColor: '#c7d2fe', backgroundColor: '#fff', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, fontSize: 15, color: '#1e293b' },
  cancelLink: { alignSelf: 'flex-start', marginTop: 10 },
  cancelLinkText: { color: '#6366f1', fontSize: 12, fontWeight: '600' },
});