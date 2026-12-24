import { useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Share, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/Text';
import { Button, Card, ErrorBox, Header, Input, s } from '../components/ui';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { colors } from '../lib/theme';

/** Policy and terms, download my data, delete my account. */
export default function Privacy() {
  const { config, signOut, patient, setPatient } = useSession();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const download = async () => {
    setBusy(true); setError('');
    try {
      const data = await api.get('/patient/privacy/export');
      const text = JSON.stringify(data, null, 2);
      if (Platform.OS === 'web') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        a.download = `medfinder-data-${String(data.exportedAt).slice(0, 10)}.json`;
        a.click();
      } else {
        await Share.share({ title: 'My MedFinder data', message: text });
      }
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError('');
    try { await api.del('/patient/me', { password }); await signOut(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  const link = (label: string, url: string) => (
    <Pressable onPress={() => Linking.openURL(url)} style={[s.row, { paddingVertical: 14 }]} accessibilityRole="link">
      <Ionicons name="document-text-outline" size={20} color={colors.green3} />
      <Text style={[s.body, { flex: 1 }]}>{label}</Text>
      <Ionicons name="open-outline" size={18} color={colors.muted} />
    </Pressable>
  );

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <Header title="Privacy" />
      <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 48 }]} keyboardShouldPersistTaps="handled">
        <Text style={s.muted}>MedFinder never sells your information. Pharmacies only see what they need to fill your orders.</Text>
        {!!error && <ErrorBox text={error} />}
        {patient?.consentNeeded && (
          <Card style={{ gap: 10 }}>
            <Text style={s.h3}>Updated Privacy Policy and Terms</Text>
            <Text style={s.muted}>Please read them below, then accept to keep using MedFinder.</Text>
            <Button small title="I accept" onPress={async () => {
              try { await api.post('/patient/privacy/accept', { version: config.policyVersion }); const r = await api.get('/patient/me'); setPatient(r.patient); }
              catch (e: any) { setError(e.message); }
            }} />
          </Card>
        )}
        <Card style={{ paddingVertical: 2 }}>
          {link('Privacy Policy', config.privacyUrl)}
          <View style={{ height: 1, backgroundColor: colors.line }} />
          {link('Terms of Use', config.termsUrl)}
        </Card>
        <Card style={{ gap: 10 }}>
          <Text style={s.h3}>Download my data</Text>
          <Text style={s.muted}>Get a copy of your profile, addresses, orders, favourites, alerts, searches and devices.</Text>
          <Button small variant="secondary" icon="download-outline" title="Download my data" onPress={download} loading={busy && !deleting} />
        </Card>
        <Card style={{ gap: 10 }}>
          <Text style={s.h3}>Delete my account</Text>
          <Text style={s.muted}>Removes your personal details, photos, prescriptions, addresses and devices. Pharmacies keep a record of past orders without your name. This can't be undone.</Text>
          {!deleting ? <Button small variant="danger" title="Delete my account" onPress={() => setDeleting(true)} /> : (
            <View style={{ gap: 10 }}>
              <Input label="Enter your password to confirm" value={password} onChangeText={setPassword} secureTextEntry />
              <Button variant="danger" title="Delete my account forever" onPress={remove} loading={busy} disabled={!password} />
              <Button variant="ghost" title="Keep my account" onPress={() => { setDeleting(false); setPassword(''); }} />
            </View>
          )}
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}
