import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/Text';
import { Button, Chip, Empty, ErrorBox, Header, Input, Loading, s } from '../components/ui';
import { api, type SavedAddress } from '../lib/api';
import { confirmBox } from '../lib/dialog';
import { useSession } from '../lib/session';
import { pickLocation } from '../lib/pick';
import { colors, font } from '../lib/theme';

const LABELS = ['Home', 'Work', 'Family'];

/** Home, work and other addresses for delivery. The default one is used for checkout and Home. */
export default function Addresses() {
  const { setPatient, coords } = useSession();
  const [list, setList] = useState<SavedAddress[] | null>(null);
  const [editing, setEditing] = useState<Partial<SavedAddress> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get('/patient/addresses').then((r) => setList(r.addresses)).catch((e) => setError(e.message)); }, []);

  const done = (r: { addresses: SavedAddress[]; patient: any }) => { setList(r.addresses); setPatient(r.patient); setEditing(null); };
  const save = async () => {
    if (!editing) return;
    setBusy(true); setError('');
    const pin = editing.lat != null && editing.lng != null ? { lat: editing.lat, lng: editing.lng } : {};
    const body = { label: editing.label?.trim(), address: editing.address?.trim(), ...pin };
    try { done(editing.id ? await api.patch(`/patient/addresses/${editing.id}`, body) : await api.post('/patient/addresses', body)); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const makeDefault = async (a: SavedAddress) => { try { done(await api.patch(`/patient/addresses/${a.id}`, { isDefault: true })); } catch (e: any) { setError(e.message); } };
  const remove = (a: SavedAddress) => confirmBox(`Delete ${a.label}?`, a.address, async () => { try { done(await api.del(`/patient/addresses/${a.id}`)); } catch (e: any) { setError(e.message); } });

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <Header title="Saved addresses" />
      <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 40 }]} keyboardShouldPersistTaps="handled">
        {!!error && <ErrorBox text={error} />}
        {!list ? <Loading /> : list.length === 0 && !editing ? (
          <Empty icon="location-outline" title="No saved addresses yet" text="Save home or work once, then pick it at checkout instead of typing it." action={<Button title="Add an address" icon="add" onPress={() => setEditing({ label: 'Home', address: '' })} />} />
        ) : (
          <>
            {list.map((a) => (
              <View key={a.id} style={{ flexDirection: 'row', gap: 14, alignItems: 'center', backgroundColor: colors.tint2, borderRadius: 20, padding: 16 }}>
                <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name={a.label.toLowerCase() === 'work' ? 'briefcase-outline' : 'home-outline'} size={22} color={colors.accent} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={[s.row, { gap: 8 }]}>
                    <Text style={s.h3}>{a.label}</Text>
                    {a.isDefault && <Text style={{ fontFamily: font.bold, fontSize: 12, color: colors.green3 }}>Default</Text>}
                  </View>
                  <Text style={s.muted} numberOfLines={2}>{a.address}</Text>
                  <View style={[s.row, { gap: 16, marginTop: 6 }]}>
                    {!a.isDefault && <Pressable onPress={() => makeDefault(a)} hitSlop={6}><Text style={link()}>Make default</Text></Pressable>}
                    <Pressable onPress={() => setEditing(a)} hitSlop={6}><Text style={link()}>Edit</Text></Pressable>
                    <Pressable onPress={() => remove(a)} hitSlop={6}><Text style={[link(), { color: colors.red }]}>Delete</Text></Pressable>
                  </View>
                </View>
              </View>
            ))}
            {!editing && list.length < 10 && <Button title="Add an address" icon="add" variant="secondary" onPress={() => setEditing({ label: LABELS.find((l) => !list.some((a) => a.label === l)) || '', address: '' })} />}
          </>
        )}

        {editing && (
          <View style={{ gap: 14, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16 }}>
            <Text style={s.h2}>{editing.id ? `Edit ${editing.label}` : 'New address'}</Text>
            <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
              {LABELS.map((l) => <Chip key={l} label={l} active={editing.label === l} onPress={() => setEditing({ ...editing, label: l })} />)}
            </View>
            <Input label="Name" value={editing.label || ''} onChangeText={(label) => setEditing({ ...editing, label })} placeholder="e.g. Home, Mum's house" maxLength={40} />
            <Input label="Address" icon="home-outline" value={editing.address || ''} onChangeText={(address) => setEditing({ ...editing, address })} placeholder="House number, street, landmark" multiline />
            <Pressable onPress={async () => {
                const p = await pickLocation({ purpose: 'address', start: editing.lat != null && editing.lng != null ? { lat: editing.lat, lng: editing.lng } : coords.source !== 'default' ? coords : null });
                if (p && !p.noPin) setEditing((e) => e && ({ ...e, lat: p.lat, lng: p.lng, address: e.address?.trim() ? e.address : p.address }));
              }} style={[s.row, { gap: 10, padding: 12, borderRadius: 14, backgroundColor: colors.tint2 }]} accessibilityRole="button">
              <Ionicons name={editing.lat != null ? 'checkmark-circle' : 'map-outline'} size={22} color={colors.accent} />
              <Text style={[s.body, { flex: 1, fontSize: 14 }]}>{editing.lat != null ? 'Pinned on the map. Tap to move the pin.' : 'Set the pin on the map so riders can find it'}</Text>
            </Pressable>
            <View style={[s.row, { gap: 10 }]}>
              <Button title="Cancel" variant="ghost" onPress={() => setEditing(null)} style={{ flex: 1 }} />
              <Button title="Save address" onPress={save} loading={busy} disabled={!editing.label?.trim() || (editing.address?.trim().length ?? 0) < 5} style={{ flex: 1 }} />
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const link = () => ({ fontFamily: font.bold, fontSize: 13, color: colors.accent });
