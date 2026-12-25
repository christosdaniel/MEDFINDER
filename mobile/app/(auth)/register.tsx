import { useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Button, ErrorBox, Header, Input, s } from '../../components/ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { colors, font } from '../../lib/theme';

export const PASSWORD_HINT = 'At least 8 characters, with letters and numbers';
const passwordOk = (p: string) => p.length >= 8 && /[a-z]/i.test(p) && /\d/.test(p);

export default function Register() {
  const router = useRouter();
  const { config } = useSession();
  const [f, setF] = useState({ firstName: '', lastName: '', phone: '', email: '', age: '', password: '' });
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  const submit = async () => {
    if (!passwordOk(f.password)) { setError(`Password needs ${PASSWORD_HINT.toLowerCase()}`); return; }
    setBusy(true); setError('');
    try {
      const r = await api.post('/patient/auth/register', { ...f, age: f.age || undefined, acceptTerms: agree });
      router.push({ pathname: '/(auth)/verify', params: { email: r.email, sentTo: r.sentTo ?? r.email, devOtp: r.devOtp ?? '' } });
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: colors.surface }]} edges={['top', 'bottom']}>
      <Header title="" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[s.pad, { paddingTop: 8 }]} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 6 }}>
            <Text style={s.h1}>Create your account</Text>
            <Text style={s.muted}>We'll email you a code to confirm it's you.</Text>
          </View>
          {!!error && <ErrorBox text={error} />}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}><Input label="First name" value={f.firstName} onChangeText={set('firstName')} autoComplete="given-name" /></View>
            <View style={{ flex: 1 }}><Input label="Last name" value={f.lastName} onChangeText={set('lastName')} autoComplete="family-name" /></View>
          </View>
          <Input label="Email" icon="mail-outline" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoComplete="email" placeholder="you@example.com" />
          <Input label="Phone number" icon="call-outline" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="024 123 4567" autoComplete="tel" hint="Pharmacies use it to reach you about orders" />
          <Input label="Age (optional)" value={f.age} onChangeText={set('age')} keyboardType="number-pad" />
          <Input label="Password" icon="lock-closed-outline" value={f.password} onChangeText={set('password')} secureTextEntry hint={PASSWORD_HINT} autoComplete="new-password" />
          <Pressable onPress={() => setAgree((a) => !a)} accessibilityRole="checkbox" accessibilityState={{ checked: agree }} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
            <Ionicons name={agree ? 'checkbox' : 'square-outline'} size={22} color={agree ? colors.green : colors.muted} />
            <Text style={[s.body, { flex: 1, fontSize: 14 }]}>
              I agree to the <Text onPress={() => Linking.openURL(config.termsUrl)} style={{ color: colors.green3, fontFamily: font.bold }}>Terms</Text> and{' '}
              <Text onPress={() => Linking.openURL(config.privacyUrl)} style={{ color: colors.green3, fontFamily: font.bold }}>Privacy Policy</Text>
            </Text>
          </Pressable>
          <Button title="Create account" onPress={submit} loading={busy} disabled={!f.firstName || !f.lastName || !f.phone || !f.email || !f.password || !agree} />
          <Pressable onPress={() => router.replace('/(auth)/login')}>
            <Text style={[s.muted, { textAlign: 'center' }]}>Already have an account? <Text style={{ color: colors.green3, fontFamily: font.bold }}>Log in</Text></Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
