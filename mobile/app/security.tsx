import { useState } from 'react';
import { Image, Linking, Platform, Pressable, ScrollView, Share, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/Text';
import { Button, Card, ErrorBox, Header, Input, Loading, s } from '../components/ui';
import { CodeInput } from '../components/CodeInput';
import { api } from '../lib/api';
import { confirmBox, show } from '../lib/dialog';
import { useApi, useSession } from '../lib/session';
import { colors, font } from '../lib/theme';
import { PASSWORD_HINT } from './(auth)/register';

type Device = { id: string; device: string; createdAt: string; lastSeenAt: string; current: boolean };
type Security = { twoFactor: boolean; emailVerified: boolean; email: string | null; passwordWeak: boolean; sessions: Device[] };
type Setup = { secret: string; otpauthUrl: string; qrPng: string };

const when = (d: string) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Password, two-step login and signed-in devices. */
export default function SecurityScreen() {
  const { data, loading, reload } = useApi<Security>('/patient/security');
  const { patient, setPatient } = useSession();
  if (loading && !data) return <SafeAreaView style={s.screen}><Header title="Security" /><Loading /></SafeAreaView>;
  if (!data) return null;
  const refresh = async () => { await reload(); if (patient) api.get('/patient/me').then((r) => setPatient(r.patient)).catch(() => {}); };
  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <Header title="Security" />
      <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 48 }]} keyboardShouldPersistTaps="handled">
        {data.passwordWeak && (
          <View style={{ flexDirection: 'row', gap: 10, backgroundColor: colors.sunBg, borderRadius: 16, padding: 12 }}>
            <Ionicons name="warning-outline" size={18} color={colors.amberText} />
            <Text style={{ color: colors.amberText, flex: 1, fontSize: 14 }}>Your password is easy to guess. Please choose a stronger one below.</Text>
          </View>
        )}
        <TwoStep on={data.twoFactor} onChange={refresh} />
        <Devices list={data.sessions} onChange={reload} />
        <ChangePassword onDone={refresh} />
      </ScrollView>
    </SafeAreaView>
  );
}

function TwoStep({ on, onChange }: { on: boolean; onChange: () => void }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const start = async () => { setError(''); try { setSetup(await api.post('/patient/security/2fa/setup')); } catch (e: any) { setError(e.message); } };
  const confirm = async (c = code) => {
    setBusy(true); setError('');
    try { const r = await api.post('/patient/security/2fa/confirm', { code: c }); setBackupCodes(r.backupCodes); setSetup(null); setCode(''); onChange(); }
    catch (e: any) { setError(e.message); setCode(''); } finally { setBusy(false); }
  };
  const disable = async () => {
    setBusy(true); setError('');
    try { await api.post('/patient/security/2fa/disable', { password, code }); setDisabling(false); setPassword(''); setCode(''); onChange(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Card style={{ gap: 14 }}>
      <View style={s.row}>
        <Ionicons name="shield-checkmark-outline" size={22} color={on ? colors.green : colors.muted} />
        <View style={{ flex: 1 }}>
          <Text style={s.h3}>Two-step login</Text>
          <Text style={s.muted}>{on ? 'On. Signing in needs your password and a code from your authenticator app.' : 'Add a code from an authenticator app (Google Authenticator, Microsoft Authenticator) when you sign in.'}</Text>
        </View>
      </View>
      {!!error && <ErrorBox text={error} />}

      {backupCodes && (
        <View style={{ gap: 10, backgroundColor: colors.tint2, borderRadius: 14, padding: 14 }}>
          <Text style={s.h3}>Save your backup codes</Text>
          <Text style={s.muted}>If you lose your phone, each code lets you sign in once. They won't be shown again.</Text>
          <Text selectable style={{ fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 15, lineHeight: 24, color: colors.text }}>{backupCodes.join('\n')}</Text>
          <Button small variant="secondary" icon="share-outline" title="Copy or share codes" onPress={() => Share.share({ message: `MedFinder backup codes:\n${backupCodes.join('\n')}` })} />
          <Button small variant="ghost" title="I've saved them" onPress={() => setBackupCodes(null)} />
        </View>
      )}

      {!on && !setup && !backupCodes && <Button title="Turn on two-step login" onPress={start} />}

      {setup && (
        <View style={{ gap: 12 }}>
          <Text style={s.body}>1. Scan this code with your authenticator app, or tap the button on this phone.</Text>
          <Image source={{ uri: setup.qrPng }} style={{ width: 200, height: 200, alignSelf: 'center', borderRadius: 8, backgroundColor: '#fff' }} accessibilityLabel="QR code for your authenticator app" />
          {Platform.OS !== 'web' && <Button small variant="secondary" icon="open-outline" title="Open in authenticator app" onPress={() => Linking.openURL(setup.otpauthUrl).catch(() => show('No authenticator app found', 'Install one, or type the key below into it.'))} />}
          <Text style={s.muted}>Or type this key: <Text selectable style={{ fontFamily: font.bold, color: colors.text }}>{setup.secret}</Text></Text>
          <Text style={s.body}>2. Enter the 6-digit code it shows.</Text>
          <CodeInput value={code} onChange={setCode} onComplete={confirm} autoFocus={false} />
          <Button title="Turn on" onPress={() => confirm()} loading={busy} disabled={code.length !== 6} />
          <Button variant="ghost" title="Cancel" onPress={() => { setSetup(null); setCode(''); }} />
        </View>
      )}

      {on && !disabling && !backupCodes && <Button variant="danger" title="Turn off two-step login" onPress={() => setDisabling(true)} />}
      {disabling && (
        <View style={{ gap: 12 }}>
          <Input label="Password" value={password} onChangeText={setPassword} secureTextEntry />
          <Input label="Code from your app or a backup code" value={code} onChangeText={setCode} autoCapitalize="none" />
          <Button variant="danger" title="Turn off" onPress={disable} loading={busy} disabled={!password || code.length < 6} />
          <Button variant="ghost" title="Cancel" onPress={() => { setDisabling(false); setCode(''); setPassword(''); }} />
        </View>
      )}
    </Card>
  );
}

function Devices({ list, onChange }: { list: Device[]; onChange: () => void }) {
  const signOutOne = async (id: string) => { try { await api.del(`/patient/security/sessions/${id}`); onChange(); } catch (e: any) { show('Could not sign out device', e.message); } };
  const signOutOthers = () => confirmBox('Sign out other devices?', 'Every other phone or browser signed in to your account will need to log in again.', async () => {
    try { await api.post('/patient/security/sessions/revoke-all'); onChange(); } catch (e: any) { show('Could not sign out devices', e.message); }
  });
  return (
    <Card style={{ gap: 4 }}>
      <Text style={[s.h3, { marginBottom: 6 }]}>Where you're signed in</Text>
      {list.map((d, i) => (
        <View key={d.id} style={[s.row, { paddingVertical: 10 }, i > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}>
          <Ionicons name={/iphone|android|phone/i.test(d.device) ? 'phone-portrait-outline' : 'desktop-outline'} size={20} color={colors.green3} />
          <View style={{ flex: 1 }}>
            <Text style={s.body}>{d.device}{d.current ? ' (this device)' : ''}</Text>
            <Text style={s.hint}>Last active {when(d.lastSeenAt)}</Text>
          </View>
          {!d.current && <Pressable onPress={() => signOutOne(d.id)} hitSlop={8}><Text style={{ color: colors.red, fontFamily: font.semibold }}>Sign out</Text></Pressable>}
        </View>
      ))}
      {list.length > 1 && <Button small variant="secondary" title="Sign out all other devices" onPress={signOutOthers} style={{ marginTop: 8 }} />}
    </Card>
  );
}

function ChangePassword({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ current: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError('');
    try { await api.post('/patient/security/password', f); setF({ current: '', password: '' }); show('Password changed', 'Other devices have been signed out.'); onDone(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Card style={{ gap: 12 }}>
      <Text style={s.h3}>Change password</Text>
      {!!error && <ErrorBox text={error} />}
      <Input label="Current password" value={f.current} onChangeText={(current) => setF({ ...f, current })} secureTextEntry autoComplete="current-password" />
      <Input label="New password" value={f.password} onChangeText={(password) => setF({ ...f, password })} secureTextEntry hint={PASSWORD_HINT} autoComplete="new-password" />
      <Button title="Change password" onPress={save} loading={busy} disabled={!f.current || f.password.length < 8} />
    </Card>
  );
}
