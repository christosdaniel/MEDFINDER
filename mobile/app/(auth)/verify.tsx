import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Button, ErrorBox, Header, s } from '../../components/ui';
import { CodeInput, DevCode } from '../../components/CodeInput';
import { api } from '../../lib/api';
import { handleAuthAnswer } from '../../lib/authResult';
import { useSession } from '../../lib/session';
import { colors, font } from '../../lib/theme';

export default function Verify() {
  const { email, sentTo, devOtp } = useLocalSearchParams<{ email: string; sentTo?: string; devOtp?: string }>();
  const router = useRouter();
  const { signIn } = useSession();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(30);
  const [hint, setHint] = useState(devOtp || '');

  useEffect(() => { const t = setInterval(() => setWait((w) => (w > 0 ? w - 1 : 0)), 1000); return () => clearInterval(t); }, []);

  const submit = async (c = code) => {
    setBusy(true); setError('');
    try { await handleAuthAnswer(await api.post('/patient/auth/verify-email', { email, code: c }), router, signIn); }
    catch (e: any) { setError(e.message); setCode(''); } finally { setBusy(false); }
  };
  const resend = async () => {
    try { const r = await api.post('/patient/auth/resend-code', { email, purpose: 'verify' }); setWait(30); setHint(r.devOtp || ''); setError(''); }
    catch (e: any) { setError(e.message); }
  };

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: colors.surface }]}>
      <Header title="" />
      <View style={s.pad}>
        <View style={{ gap: 6 }}>
          <Text style={s.h1}>Check your email</Text>
          <Text style={s.muted}>We sent a 6-digit code to {sentTo || email}. It expires in 10 minutes. Check your spam folder if you can't find it.</Text>
        </View>
        {!!error && <ErrorBox text={error} />}
        <CodeInput value={code} onChange={setCode} onComplete={submit} />
        <DevCode code={hint} />
        <Button title="Verify" onPress={() => submit()} loading={busy} disabled={code.length !== 6} />
        <Pressable onPress={resend} disabled={wait > 0}>
          <Text style={[s.muted, { textAlign: 'center' }]}>{wait > 0 ? `Send a new code in ${wait}s` : <Text style={{ color: colors.green3, fontFamily: font.bold }}>Send a new code</Text>}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
