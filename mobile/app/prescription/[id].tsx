import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text, TextInput } from '../../components/Text';
import { Badge, Button, Card, Empty, ErrorBox, Header, Loading, s } from '../../components/ui';
import PrivateImage, { openPrivateFile } from '../../components/PrivateImage';
import { api, type Match, type MedicineSummary, type PharmacySummary, type Rx } from '../../lib/api';
import { useApi, useSession } from '../../lib/session';
import { colors, font, km, money } from '../../lib/theme';

type Line = { medicineId: number; name: string; strength: string; quantity: number };

/** Step 2: list the medicines on the prescription, then compare pharmacies and order. */
export default function PrescriptionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { coords, startCart, q } = useSession();
  const { data, loading } = useApi<{ prescriptions: Rx[] }>('/patient/prescriptions', [id]);
  const rx = data?.prescriptions.find((p) => String(p.id) === String(id));
  const [lines, setLines] = useState<Line[]>([]);
  const [suggested, setSuggested] = useState(false);
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<MedicineSummary[]>([]);
  const [results, setResults] = useState<Match[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  // Paid AI plan only: the server suggests the list from the photo; otherwise it says it can't.
  useEffect(() => {
    api.post<{ available: boolean; items?: Line[] }>(`/patient/prescriptions/${id}/read`).then((r) => {
      if (r.available && r.items?.length) { setLines(r.items); setSuggested(true); }
    }).catch(() => {});
  }, [id]);

  useEffect(() => {
    if (term.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => api.get(`/medicines/search?q=${encodeURIComponent(term.trim())}`).then((r) => setFound(r.results.slice(0, 6))).catch(() => {}), 300);
    return () => clearTimeout(t);
  }, [term]);

  const add = (m: MedicineSummary) => {
    setLines((ls) => (ls.some((l) => l.medicineId === m.id) ? ls : [...ls, { medicineId: m.id, name: m.name, strength: m.strength, quantity: 1 }]));
    setTerm(''); setFound([]); setResults(null);
  };
  const setQty = (mid: number, qty: number) => { setResults(null); setLines((ls) => (qty <= 0 ? ls.filter((l) => l.medicineId !== mid) : ls.map((l) => (l.medicineId === mid ? { ...l, quantity: Math.min(100, qty) } : l)))); };

  const find = async () => {
    setBusy('find'); setError('');
    try {
      const r = await api.post<{ results: Match[] }>('/patient/prescriptions/match', { items: lines.map(({ medicineId, quantity }) => ({ medicineId, quantity })), lat: coords.lat, lng: coords.lng });
      setResults(r.results);
    } catch (e: any) { setError(e.message); } finally { setBusy(''); }
  };

  const orderFrom = async (m: Match) => {
    setBusy(`order-${m.pharmacy.id}`); setError('');
    try {
      const { pharmacy, stock } = await api.get<{ pharmacy: PharmacySummary; stock: { medicine: { id: number }; imageId?: number | null }[] }>(`/pharmacies/${m.pharmacy.id}?${q}`);
      const items = m.lines.filter((l) => l.available && l.price != null).map((l) => ({
        medicineId: l.medicineId, name: l.name, strength: l.strength, price: l.price as number, was: l.was ?? null, tag: l.tag ?? null, quantity: l.quantity,
        requiresPrescription: l.requiresPrescription, imageId: stock.find((x) => x.medicine.id === l.medicineId)?.imageId ?? null,
      }));
      startCart(pharmacy, items, rx?.id ?? null);
      router.push('/checkout');
    } catch (e: any) { setError(e.message); } finally { setBusy(''); }
  };

  const ready = lines.length > 0;
  const missingText = (m: Match) => m.lines.filter((l) => !l.available).map((l) => (l.short ? `${l.name} (not enough)` : l.name)).join(', ');

  if (loading && !data) return <SafeAreaView style={s.screen}><Header title="Your prescription" /><Loading /></SafeAreaView>;
  if (!rx) return <SafeAreaView style={s.screen}><Header title="Your prescription" /><Empty icon="document-text-outline" title="Prescription not found" text="It may have been deleted." action={<Button title="Add a prescription" onPress={() => router.replace('/prescription/new')} />} /></SafeAreaView>;

  return (
    <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
      <Header title="Your prescription" subtitle={rx.label || undefined} />
      <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 40 }]} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => Platform.OS === 'web' && openPrivateFile(rx.fileId).catch(() => {})} accessibilityLabel="Your prescription">
          <PrivateImage fileId={rx.fileId} mime={rx.mime} style={{ width: '100%', height: rx.mime === 'application/pdf' ? 90 : 220, borderRadius: 16 }} />
        </Pressable>

        <Text style={s.h3}>Medicines on this prescription</Text>
        {suggested && <Text style={[s.muted, { fontSize: 13 }]}>We read these from your prescription. Check the names and quantities.</Text>}
        {lines.map((l) => (
          <Card key={l.medicineId} style={s.row}>
            <View style={{ flex: 1 }}><Text style={s.h3}>{l.name} <Text style={s.muted}>{l.strength}</Text></Text></View>
            <View style={[s.row, { gap: 6 }]}>
              <Pressable onPress={() => setQty(l.medicineId, l.quantity - 1)} style={step()} accessibilityLabel={`Less ${l.name}`}><Ionicons name={l.quantity === 1 ? 'trash-outline' : 'remove'} size={16} color={colors.accent} /></Pressable>
              <Text style={{ fontFamily: font.bold, minWidth: 22, textAlign: 'center' }}>{l.quantity}</Text>
              <Pressable onPress={() => setQty(l.medicineId, l.quantity + 1)} style={step()} accessibilityLabel={`More ${l.name}`}><Ionicons name="add" size={16} color={colors.accent} /></Pressable>
            </View>
          </Card>
        ))}
        <View style={[s.inputWrap, { backgroundColor: colors.surface }]}>
          <Ionicons name="add-circle-outline" size={20} color={colors.muted} />
          <TextInput value={term} onChangeText={setTerm} placeholder={lines.length ? 'Add another medicine' : 'Type a medicine name, e.g. Amoxicillin'} placeholderTextColor={colors.placeholder} style={s.input} autoCorrect={false} />
        </View>
        {found.map((m) => (
          <Pressable key={m.id} onPress={() => add(m)} style={[s.row, { paddingVertical: 8 }]}>
            <Ionicons name="add" size={18} color={colors.green3} />
            <Text style={{ flex: 1 }}>{m.name} <Text style={s.muted}>{m.strength}</Text></Text>
            {m.requiresPrescription && <Badge label="Prescription" tone="blue" />}
          </Pressable>
        ))}

        {!!error && <ErrorBox text={error} />}
        <Button title="Find pharmacies" icon="search" onPress={find} loading={busy === 'find'} disabled={!ready || !!busy} />

        {results && (results.length === 0 ? (
          <Empty icon="storefront-outline" title="No pharmacy has these right now" text="Try fewer medicines, or set a restock alert from the medicine page." />
        ) : (
          <View style={{ gap: 12 }}>
            <Text style={s.h3}>{results.length} {results.length === 1 ? 'pharmacy' : 'pharmacies'}</Text>
            {results.map((m) => (
              <Card key={m.pharmacy.id} style={{ gap: 8 }}>
                <View style={s.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.h3}>{m.pharmacy.name}</Text>
                    <Text style={s.muted}>{[m.pharmacy.area, km(m.distanceKm)].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <Text style={{ fontFamily: font.heavy, fontSize: 16, color: colors.text }}>{money(m.total)}</Text>
                </View>
                {m.hasAll ? <Badge label="Has everything" tone="green" /> : <Text style={{ color: colors.amberText, fontSize: 13 }}>Missing: {missingText(m)}</Text>}
                <Text style={[s.muted, { fontSize: 12 }]}>{m.pharmacy.offersDelivery ? `Pickup or delivery (${money(m.pharmacy.deliveryFee)})` : 'Pickup only'}</Text>
                <Button title={m.hasAll ? 'Order from here' : 'Order what they have'} small onPress={() => orderFrom(m)} loading={busy === `order-${m.pharmacy.id}`} disabled={!!busy || m.missing === m.lines.length} />
              </Card>
            ))}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const step = () => ({ width: 30, height: 30, borderRadius: 8, borderWidth: 1, borderColor: colors.line, alignItems: 'center' as const, justifyContent: 'center' as const });
