import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { Text } from '../../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Button, ErrorBox, Header, Input, s } from '../../components/ui';
import { api } from '../../lib/api';
import { handleAuthAnswer } from '../../lib/authResult';
import { useSession } from '../../lib/session';
import { colors, font } from '../../lib/theme';

export default function Login() {
  const router = useRouter();
  const { signIn, lastPhone } = useSession();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Remember the phone number or email used last time so login is quick.
  useEffect(() => { if (lastPhone && !login) setLogin(lastPhone.replace(/^\+233/, '0')); }, [lastPhone]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    setBusy(true); setError('');
    try {
      await handleAuthAnswer(await api.post('/patient/auth/login', { login: login.trim(), password }), router, signIn);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: colors.surface }]} edges={['top', 'bottom']}>
      <Header title="" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[s.pad, { paddingTop: 8 }]} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 6 }}>
            <Text style={s.h1}>Welcome back</Text>
            <Text style={s.muted}>Log in with your phone number or email.</Text>
          </View>
          {!!error && <ErrorBox text={error} />}
          <Input label="Phone number or email" icon="person-outline" value={login} onChangeText={setLogin} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="024 123 4567 or you@example.com" autoComplete="username" textContentType="username" />
          <Input label="Password" icon="lock-closed-outline" value={password} onChangeText={setPassword} secureTextEntry placeholder="Your password" autoComplete="password" textContentType="password" onSubmitEditing={submit} />
          <Pressable onPress={() => router.push({ pathname: '/(auth)/forgot', params: { login } })}>
            <Text style={{ color: colors.green3, fontFamily: font.semibold, textAlign: 'right' }}>Forgot password?</Text>
          </Pressable>
          <Button title="Log in" onPress={submit} loading={busy} disabled={!login || !password} />
          <Pressable onPress={() => router.replace('/(auth)/register')}>
            <Text style={[s.muted, { textAlign: 'center' }]}>New here? <Text style={{ color: colors.green3, fontFamily: font.bold }}>Create an account</Text></Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
