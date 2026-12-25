import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Text } from '../../components/Text';
import { Button, Card, ErrorBox, Header, s } from '../../components/ui';
import PrivateImage from '../../components/PrivateImage';
import { useApi } from '../../lib/session';
import { addPrescription, type RxSource } from '../../lib/prescriptions';
import type { Rx } from '../../lib/api';
import { colors, fmtDateTime } from '../../lib/theme';

/** Step 1: add a prescription (photo, picture or PDF) or pick a saved one. */
export default function NewPrescription() {
  const router = useRouter();
  const { data } = useApi<{ prescriptions: Rx[] }>('/patient/prescriptions', []);
  const [busy, setBusy] = useState<RxSource | null>(null);
  const [error, setError] = useState('');

  const add = async (source: RxSource) => {
    setBusy(source); setError('');
    try {
      const rx = await addPrescription(source);
      if (rx) router.replace({ pathname: '/prescription/[id]', params: { id: String(rx.id) } });
    } catch (e: any) { setError(e.message); } finally { setBusy(null); }
  };

  return (
    <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
      <Header title="Order with a prescription" />
      <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 30 }]}>
        <Text style={s.muted}>Add your prescription, list the medicines on it, and we'll show which pharmacies have them.</Text>
        <Button title="Take a photo" icon="camera-outline" onPress={() => add('camera')} loading={busy === 'camera'} disabled={!!busy} />
        <Button title="Choose a photo" icon="image-outline" variant="secondary" onPress={() => add('library')} loading={busy === 'library'} disabled={!!busy} />
        <Button title="Choose a PDF" icon="document-outline" variant="secondary" onPress={() => add('pdf')} loading={busy === 'pdf'} disabled={!!busy} />
        {!!error && <ErrorBox text={error} />}
        <View style={[s.row, { alignItems: 'flex-start', gap: 10 }]}>
          <Ionicons name="lock-closed-outline" size={18} color={colors.green3} />
          <Text style={[s.muted, { flex: 1, fontSize: 13 }]}>Your prescription is stored encrypted. Only you and the pharmacy you order from can see it. You can delete it any time.</Text>
        </View>
        {!!data?.prescriptions.length && (
          <View style={{ gap: 10 }}>
            <Text style={s.h3}>Or use a saved prescription</Text>
            {data.prescriptions.slice(0, 5).map((p) => (
              <Card key={p.id} onPress={() => router.replace({ pathname: '/prescription/[id]', params: { id: String(p.id) } })} style={s.row}>
                <PrivateImage fileId={p.fileId} mime={p.mime} style={{ width: 48, height: 48, borderRadius: 10 }} />
                <View style={{ flex: 1 }}><Text style={s.h3}>{p.label || 'Prescription'}</Text><Text style={s.muted}>{fmtDateTime(p.createdAt)}</Text></View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Card>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
