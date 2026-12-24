import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Text } from '../../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Button, ErrorBox, Header, Input, s } from '../../components/ui';
import { api } from '../../lib/api';
import { handleAuthAnswer } from '../../lib/authResult';
import { PASSWORD_HINT } from './register';
import { useSession } from '../../lib/session';
import { colors } from '../../lib/theme';

export default function Forgot() {
  const params = useLocalSearchParams<{ login?: string }>();
  const router = useRouter();
  const { signIn } = useSession();
  const [login, setLogin] = useState(params.login || '');
  const [sent, setSent] = useState(false);
  const [dev, setDev] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true); setError('');
    try { const r = await api.post('/patient/auth/forgot-password', { login: login.trim() }); setSent(true); setDev(r.devOtp || ''); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const reset = async () => {
    setBusy(true); setError('');
    try { await handleAuthAnswer(await api.post('/patient/auth/reset-password', { login: login.trim(), code, password }), router, signIn); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: colors.surface }]}>
      <Header title="Reset password" />
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        {!!error && <ErrorBox text={error} />}
        <Input label="Phone number or email" icon="person-outline" value={login} onChangeText={setLogin} autoCapitalize="none" keyboardType="email-address" editable={!sent} hint="We'll email a reset code to the address on your account" />
        {!sent ? <Button title="Send reset code" onPress={send} loading={busy} disabled={!login} /> : (
          <View style={{ gap: 16 }}>
            <Text style={s.muted}>If an account matches, we've emailed it a 6-digit code. It expires in 10 minutes.</Text>
            {!!dev && <Text style={{ color: colors.amberText, backgroundColor: colors.amber, padding: 10, borderRadius: 10 }}>Test server: code {dev}</Text>}
            <Input label="6-digit code" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} />
            <Input label="New password" value={password} onChangeText={setPassword} secureTextEntry hint={PASSWORD_HINT} />
            <Button title="Reset and log in" onPress={reset} loading={busy} disabled={code.length !== 6 || password.length < 8} />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
