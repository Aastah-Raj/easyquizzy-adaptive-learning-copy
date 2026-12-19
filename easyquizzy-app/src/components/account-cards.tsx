// The account rows of the Settings screen: name, school, email and phone.
// Every row shows a label + the saved value. Tapping it opens a small editor right inside the row
// (Cancel / Save). All the server logic (school code check, email code, phone SMS code, name save)
// is the same as before; only the look changed.
// The exports keep their names and props: NameCard, SchoolCard, EmailCard, PhoneCard (+ AccountGroup, new).
import { GraduationCap, Mail, Pencil, Phone, User } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { patchUser, useAuth } from '../hooks/useAuth';
import { authApi, profileApi } from '../lib/api';

const PRIMARY = '#6366f1';

// ---- small shared pieces ----------------------------------------------------------------------

// A white rounded box that holds the rows, with a thin line between them
export function AccountGroup({ children }: { children: React.ReactNode }) {
  const items = React.Children.toArray(children);
  return (
    <View style={styles.group}>
      {items.map((c, i) => (
        <View key={i}>
          {i > 0 ? <View style={styles.divider} /> : null}
          {c}
        </View>
      ))}
    </View>
  );
}

// the green "Saved" line under a value: it disappears by itself after a few seconds
function useNotice() {
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = (msg: string) => {
    setNotice(msg);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(''), 4000);
  };
  return { notice, show };
}

type RowProps = {
  icon: React.ReactNode;
  label: string;
  value: string | null;      // null / '' = nothing saved yet
  emptyText: string;         // shown in grey when there is no value
  badge?: string;            // small green tag, for example "Verified"
  notice?: string;
  editing: boolean;
  onEdit: () => void;
  children?: React.ReactNode;   // the editor, shown only while editing
};

function Row({ icon, label, value, emptyText, badge, notice, editing, onEdit, children }: RowProps) {
  return (
    <View style={styles.row}>
      <TouchableOpacity
        style={styles.rowTop}
        activeOpacity={0.6}
        disabled={editing}
        onPress={onEdit}
        accessibilityRole="button"
        accessibilityLabel={value ? `Edit ${label}` : `Add ${label}`}
      >
        <View style={styles.iconWrap}>{icon}</View>
        <View style={styles.rowBody}>
          <Text style={styles.rowLabel}>{label}</Text>
          {value ? (
            <Text style={styles.rowValue} numberOfLines={1}>{value}</Text>
          ) : (
            <Text style={styles.rowEmpty} numberOfLines={1}>{emptyText}</Text>
          )}
          {notice ? <Text style={styles.rowNotice}>✓ {notice}</Text> : null}
        </View>
        {badge && value && !editing ? (
          <View style={styles.badge}><Text style={styles.badgeText}>{badge}</Text></View>
        ) : null}
        {!editing ? (
          <View style={styles.editWrap}>
            {value ? <Pencil size={18} color={PRIMARY} /> : <Text style={styles.addText}>Add</Text>}
          </View>
        ) : null}
      </TouchableOpacity>
      {editing ? <View style={styles.editor}>{children}</View> : null}
    </View>
  );
}

function EditorButtons({
  cancelLabel, onCancel, saveLabel, onSave, busy, busyLabel, disabled,
}: {
  cancelLabel: string; onCancel: () => void; saveLabel: string; onSave: () => void;
  busy?: boolean; busyLabel?: string; disabled?: boolean;
}) {
  const off = !!busy || !!disabled;
  return (
    <View style={styles.btnRow}>
      <TouchableOpacity style={[styles.btn, styles.btnGhost]} onPress={onCancel} disabled={!!busy}>
        <Text style={styles.btnGhostText}>{cancelLabel}</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[styles.btn, styles.btnPrimary, off && styles.btnPrimaryOff]} onPress={onSave} disabled={off}>
        <Text style={styles.btnPrimaryText}>{busy ? (busyLabel ?? 'Please wait...') : saveLabel}</Text>
      </TouchableOpacity>
    </View>
  );
}

// ---- Name: the display name (shown as the heading of Profile and on the leaderboard) ----
export function NameCard() {
  const { user } = useAuth();
  const current = user?.display_name ?? '';
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { notice, show } = useNotice();
  useEffect(() => { if (!editing) setName(user?.display_name ?? ''); }, [user?.display_name, editing]);

  function close() {
    setEditing(false);
    setName(user?.display_name ?? '');
    setError('');
    setBusy(false);
  }

  async function save() {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) {
      setError('Please enter your name.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await profileApi.update(clean);
      await patchUser({ display_name: clean });     // the heading of Profile changes at once
      setEditing(false);
      show('Name updated');
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Row
      icon={<User size={18} color={PRIMARY} />}
      label="Name"
      value={current.trim() || null}
      emptyText="Add your name"
      notice={notice}
      editing={editing}
      onEdit={() => setEditing(true)}
    >
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={(t) => { setName(t); setError(''); }}
        placeholder="Your name" placeholderTextColor="#94a3b8"
        autoFocus
        autoCapitalize="words"
        maxLength={50}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <EditorButtons cancelLabel="Cancel" onCancel={close} saveLabel="Save" onSave={save} busy={busy} busyLabel="Saving..." />
    </Row>
  );
}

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
  const { notice, show } = useNotice();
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
      const changed = res.changed !== false;
      const finalName = res.school_name ?? name;
      close();
      show(changed ? `School updated to ${finalName}` : 'That is already your school');
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Row
      icon={<GraduationCap size={18} color={PRIMARY} />}
      label="School"
      value={hasSchool ? (schoolName ?? 'School') : null}
      emptyText="No school added"
      notice={notice}
      editing={editing}
      onEdit={() => setEditing(true)}
    >
      <Text style={styles.helper}>
        {hasSchool ? 'Enter the code of your new school.' : 'Optional. Add your school code to get your own school\'s quiz.'}
      </Text>
      <TextInput
        style={[styles.input, styles.codeInput]}
        value={formatCode(code)}
        onChangeText={onChange}
        placeholder="K7M2-QX9P" placeholderTextColor="#cbd5e1"
        autoFocus
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={9}
      />
      {checking ? <Text style={styles.hint}>Checking the code...</Text> : null}
      {newName ? <Text style={styles.ok}>✓ {newName}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <EditorButtons
        cancelLabel="Cancel" onCancel={close}
        saveLabel="Save school" onSave={save}
        busy={saving} busyLabel="Saving..." disabled={checking}
      />
    </Row>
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
  const { notice, show } = useNotice();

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
      show('Email updated. Use it the next time you sign in.');
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Row
      icon={<Mail size={18} color={PRIMARY} />}
      label="Email"
      value={email || null}
      emptyText="No email"
      badge="Verified"
      notice={notice}
      editing={step !== 'view'}
      onEdit={() => setStep('enter')}
    >
      {step === 'enter' ? (
        <>
          <Text style={styles.helper}>We will send a 6-digit code to the new address.</Text>
          <TextInput
            style={styles.input}
            value={newEmail}
            onChangeText={(t) => { setNewEmail(t); setError(''); }}
            placeholder="new-email@example.com" placeholderTextColor="#94a3b8"
            keyboardType="email-address"
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
          />
        </>
      ) : (
        <>
          {info ? <Text style={styles.helper}>{info}</Text> : null}
          <TextInput
            style={[styles.input, styles.codeInput]}
            value={code}
            onChangeText={(t) => { setCode(t.replace(/[^0-9]/g, '').slice(0, 6)); setError(''); }}
            placeholder="------" placeholderTextColor="#cbd5e1"
            keyboardType="number-pad"
            autoFocus
            maxLength={6}
          />
        </>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <EditorButtons
        cancelLabel={step === 'code' ? 'Back' : 'Cancel'}
        onCancel={step === 'code' ? () => { setStep('enter'); setError(''); setInfo(''); } : close}
        saveLabel={step === 'enter' ? 'Send code' : 'Confirm'}
        onSave={step === 'enter' ? sendCode : confirm}
        busy={busy}
      />
      {step === 'code' ? (
        <TouchableOpacity onPress={close} disabled={busy} style={styles.linkBtn}>
          <Text style={styles.linkText}>Cancel</Text>
        </TouchableOpacity>
      ) : null}
    </Row>
  );
}

// ---- Phone: shows the number (or "Add"), and changes it with an SMS code ----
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
  const { notice, show } = useNotice();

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
      show('Phone number saved');
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Row
      icon={<Phone size={18} color={PRIMARY} />}
      label="Phone"
      value={phone ? showPhone(phone) : null}
      emptyText="Add your mobile number"
      badge="Verified"
      notice={notice}
      editing={step !== 'view'}
      onEdit={() => setStep('enter')}
    >
      {step === 'enter' ? (
        <>
          <Text style={styles.helper}>Your 10-digit mobile number (India, +91). We will text a code.</Text>
          <TextInput
            style={styles.input}
            value={digits}
            onChangeText={(t) => { setDigits(t.replace(/[^0-9]/g, '').slice(0, 10)); setError(''); }}
            placeholder="98765 43210" placeholderTextColor="#94a3b8"
            keyboardType="number-pad"
            autoFocus
            maxLength={10}
          />
        </>
      ) : (
        <>
          <Text style={styles.helper}>We texted a code to +91 {digits}.</Text>
          <TextInput
            style={[styles.input, styles.codeInput]}
            value={otp}
            onChangeText={(t) => { setOtp(t.replace(/[^0-9]/g, '').slice(0, 6)); setError(''); }}
            placeholder="------" placeholderTextColor="#cbd5e1"
            keyboardType="number-pad"
            autoFocus
            maxLength={6}
          />
        </>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <EditorButtons
        cancelLabel={step === 'code' ? 'Back' : 'Cancel'}
        onCancel={step === 'code' ? () => { setStep('enter'); setError(''); } : close}
        saveLabel={step === 'enter' ? 'Send code' : 'Verify & save'}
        onSave={step === 'enter' ? sendCode : confirm}
        busy={busy}
      />
      {step === 'code' ? (
        <TouchableOpacity onPress={close} disabled={busy} style={styles.linkBtn}>
          <Text style={styles.linkText}>Cancel</Text>
        </TouchableOpacity>
      ) : null}
    </Row>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#e8ecf4', overflow: 'hidden', marginBottom: 24 },
  divider: { height: 1, backgroundColor: '#eef2f7', marginLeft: 64 },

  row: { paddingHorizontal: 14 },
  rowTop: { flexDirection: 'row', alignItems: 'center', minHeight: 68, paddingVertical: 10, gap: 12 },
  iconWrap: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#eef2ff', alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1 },
  rowLabel: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  rowValue: { fontSize: 16, fontWeight: '700', color: '#1e293b', marginTop: 1 },
  rowEmpty: { fontSize: 15, color: '#94a3b8', marginTop: 1 },
  rowNotice: { fontSize: 12, fontWeight: '600', color: '#15803d', marginTop: 3 },
  badge: { backgroundColor: '#dcfce7', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 11, fontWeight: '700', color: '#15803d' },
  editWrap: { minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  addText: { color: PRIMARY, fontSize: 14, fontWeight: '700' },

  editor: { paddingBottom: 16 },
  helper: { fontSize: 12, color: '#64748b', marginBottom: 8, lineHeight: 17 },
  input: { height: 48, borderWidth: 1.5, borderColor: '#cbd5e1', backgroundColor: '#f8fafc', borderRadius: 12, paddingHorizontal: 14, fontSize: 15, color: '#1e293b' },
  codeInput: { fontSize: 20, letterSpacing: 3, textAlign: 'center', fontWeight: '700' },
  hint: { fontSize: 12, color: '#94a3b8', marginTop: 8 },
  ok: { fontSize: 13, color: '#15803d', fontWeight: '600', marginTop: 8 },
  error: { fontSize: 12, color: '#dc2626', fontWeight: '600', marginTop: 8 },

  btnRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  btn: { flex: 1, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: PRIMARY },
  btnPrimaryOff: { backgroundColor: '#c7d2fe' },
  btnPrimaryText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  btnGhost: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#c7d2fe' },
  btnGhostText: { color: PRIMARY, fontWeight: '700', fontSize: 14 },
  linkBtn: { alignSelf: 'flex-start', paddingVertical: 12 },
  linkText: { color: PRIMARY, fontSize: 13, fontWeight: '600' },
});