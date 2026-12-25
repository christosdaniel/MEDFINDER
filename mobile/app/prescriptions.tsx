import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Text } from '../components/Text';
import { Button, Card, Empty, ErrorBox, Header, Loading, s } from '../components/ui';
import PrivateImage from '../components/PrivateImage';
import { api, type Rx } from '../lib/api';
import { useApi } from '../lib/session';
import { confirmBox, show } from '../lib/dialog';
import { fmtDateTime } from '../lib/theme';

/** Saved prescriptions: use one again for a new order, or delete it. */
export default function MyPrescriptions() {
  const router = useRouter();
  const { data, loading, error, reload } = useApi<{ prescriptions: Rx[] }>('/patient/prescriptions', []);
  const remove = (p: Rx) => confirmBox('Delete this prescription?', 'It is deleted for good. Pharmacies you ordered from will no longer see it.', async () => {
    try { await api.del(`/patient/prescriptions/${p.id}`); reload(); } catch (e: any) { show("Couldn't delete", e.message); }
  });

  return (
    <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
      <Header title="My prescriptions" right={<Button title="Add" small icon="add" onPress={() => router.push('/prescription/new')} />} />
      {loading && !data ? <Loading /> : error ? <View style={s.pad}><ErrorBox text={error} /></View> : !data?.prescriptions.length ? (
        <Empty icon="document-text-outline" title="No prescriptions yet" text="Add one to see which pharmacies have your medicines." action={<Button title="Add a prescription" onPress={() => router.push('/prescription/new')} />} />
      ) : (
        <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 30 }]}>
          {data.prescriptions.map((p) => (
            <Card key={p.id} style={{ gap: 10 }}>
              <View style={s.row}>
                <PrivateImage fileId={p.fileId} mime={p.mime} style={{ width: 56, height: 56, borderRadius: 12 }} />
                <View style={{ flex: 1 }}><Text style={s.h3}>{p.label || 'Prescription'}</Text><Text style={s.muted}>Added {fmtDateTime(p.createdAt)}</Text></View>
              </View>
              <View style={[s.row, { gap: 10 }]}>
                <Button title="Use again" small onPress={() => router.push({ pathname: '/prescription/[id]', params: { id: String(p.id) } })} style={{ flex: 1 }} />
                <Button title="Delete" small variant="secondary" icon="trash-outline" onPress={() => remove(p)} style={{ flex: 1 }} />
              </View>
            </Card>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
