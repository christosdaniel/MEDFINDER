import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Button, ErrorBox, Header, Input, s } from '../../components/ui';
import { CodeInput } from '../../components/CodeInput';
import { api } from '../../lib/api';
import { handleAuthAnswer } from '../../lib/authResult';
import { useSession } from '../../lib/session';
import { colors, font } from '../../lib/theme';

/** Second step of signing in when two-step login is on. */
export default function TwoFactor() {
  const { challenge } = useLocalSearchParams<{ challenge: string }>();
  const router = useRouter();
  const { signIn } = useSession();
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (c = code) => {
    setBusy(true); setError('');
    try { await handleAuthAnswer(await api.post('/patient/auth/2fa', { challenge, code: c }), router, signIn); }
    catch (e: any) {
      setError(e.message); setCode('');
      if (/expired/i.test(e.message)) setTimeout(() => router.replace('/(auth)/login'), 1500);
    } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: colors.surface }]}>
      <Header title="" />
      <View style={s.pad}>
        <View style={{ gap: 6 }}>
          <Text style={s.h1}>Two-step login</Text>
          <Text style={s.muted}>{backup ? 'Enter one of the backup codes you saved when you turned on two-step login. Each code works once.' : 'Open your authenticator app and enter the 6-digit code for MedFinder.'}</Text>
        </View>
        {!!error && <ErrorBox text={error} />}
        {backup
          ? <Input label="Backup code" value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} placeholder="8 letters and numbers" />
          : <CodeInput value={code} onChange={setCode} onComplete={submit} />}
        <Button title="Continue" onPress={() => submit()} loading={busy} disabled={backup ? code.trim().length < 8 : code.length !== 6} />
        <Pressable onPress={() => { setBackup((b) => !b); setCode(''); setError(''); }}>
          <Text style={{ color: colors.green3, fontFamily: font.bold, textAlign: 'center' }}>{backup ? 'Use my authenticator app' : 'Lost your phone? Use a backup code'}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
