import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '../../components/Text';
import { Price } from '../../components/Price';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Badge, Button, Chip, Empty, ErrorBox, Header, Loading, s } from '../../components/ui';
import { CartBar } from '../../components/cards';
import MedicineIcon from '../../components/MedicineIcon';
import { PhotoViewer, ProfilePic } from '../../components/Photo';
import PharmacyMap from '../../components/PharmacyMap';
import { api, type MedicineSummary, type PharmacySummary, type PriceInfo } from '../../lib/api';
import { useApi, useSession } from '../../lib/session';
import { usePrefs } from '../../lib/prefs';
import { colors, eta, km, money, timeAgo, font } from '../../lib/theme';
import { confirmBox, show } from '../../lib/dialog';

type Resp = {
  medicine: MedicineSummary & { description: string | null };
  available: boolean;
  cheapest: number | null;
  pharmacies: (PriceInfo & { inventoryId: number; price: number; stock: string; stockUpdatedAt: string; pharmacy: PharmacySummary; imageId?: number | null; imageCredit?: string | null })[];
};

/** Compare every pharmacy that stocks this medicine (activity diagram: "Compare & route"). */
export default function MedicineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { q, coords, addToCart, cart, features } = useSession();
  const { prefs } = usePrefs();
  const [sort, setSort] = useState<'distance' | 'price'>(prefs.sort);
  const [alertSet, setAlertSet] = useState(false);
  const [viewing, setViewing] = useState<{ id: number; title: string; credit?: string | null } | null>(null);
  const { data, loading, error } = useApi<Resp>(`/medicines/${id}/pharmacies?${q}&sort=${sort}`, [id, q, sort]);

  const notify = async () => {
    try { await api.post('/patient/restock-alerts', { medicineId: Number(id) }); setAlertSet(true); } catch (e: any) { show('Could not set alert', e.message); }
  };

  const add = (row: Resp['pharmacies'][number]) => {
    const m = data!.medicine;
    const doAdd = () => {
      addToCart(row.pharmacy, { medicineId: m.id, name: m.name, strength: m.strength, price: row.price, was: row.was ?? null, tag: row.tag ?? null, imageId: row.imageId ?? m.imageId, requiresPrescription: !!m.requiresPrescription });
    };
    if (cart && cart.pharmacy.id !== row.pharmacy.id) {
      confirmBox('Start a new cart?', `Your cart has items from ${cart.pharmacy.name}. Orders are placed with one pharmacy at a time.`, doAdd);
    } else doAdd();
  };

  const inStock = data?.pharmacies.filter((p) => p.stock !== 'Out of stock') || [];
  const pins = inStock.filter((p) => p.pharmacy.lat).slice(0, 15).map((p) => ({ id: p.pharmacy.id, lat: p.pharmacy.lat!, lng: p.pharmacy.lng!, title: p.pharmacy.name, subtitle: money(p.price) }));

  const med = data?.medicine;
  return (
    <View style={s.screen}>
      {loading && !data ? <SafeAreaView><Header title="Medicine" /><Loading /></SafeAreaView> : error ? <SafeAreaView><Header title="Medicine" /><View style={s.pad}><ErrorBox text={error} /></View></SafeAreaView> : data && med && (
        <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
          {/* Product hero: the photo fills a mint stage */}
          <View style={{ backgroundColor: colors.tint, paddingTop: insets.top + 8, paddingBottom: 28, alignItems: 'center', borderBottomLeftRadius: 28, borderBottomRightRadius: 28 }}>
            <View style={{ alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14 }}>
              <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={roundBtn()} accessibilityLabel="Back"><Ionicons name="arrow-back" size={22} color={colors.text} /></Pressable>
            </View>
            <Pressable onPress={() => med.imageId && setViewing({ id: med.imageId, title: `${med.name} ${med.strength}`, credit: med.imageCredit })} accessibilityLabel="View photo">
              <MedicineIcon name={med.name} imageId={med.imageId} form={med.form} size={200} radius={28} />
            </Pressable>
            {med.imageCredit && <Text style={[s.hint, { fontSize: 10, marginTop: 8 }]}>{med.imageCredit}</Text>}
          </View>

          <View style={[s.pad, { paddingTop: 20 }]}>
            <View style={{ gap: 6 }}>
              <Text style={s.h1}>{med.name}</Text>
              <Text style={[s.body, { color: colors.muted }]}>{[med.strength, med.form, med.category].filter(Boolean).join(', ')}</Text>
              <View style={[s.row, { gap: 8, flexWrap: 'wrap', marginTop: 4 }]}>
                {data.cheapest !== null && <View style={pill()}><Text style={{ fontFamily: font.heavy, color: colors.accent, fontSize: 15 }}>from {money(data.cheapest)}</Text></View>}
                <View style={pill()}><Text style={{ fontFamily: font.bold, color: colors.text, fontSize: 13 }}>{inStock.length} pharmac{inStock.length === 1 ? 'y has' : 'ies have'} it</Text></View>
                {med.requiresPrescription && <Badge label="Bring your prescription" tone="blue" />}
              </View>
            </View>
            {med.description && <Text style={s.body}>{med.description}</Text>}

            {!data.available ? (
              <View style={{ gap: 12, alignItems: 'center', paddingVertical: 24, backgroundColor: colors.sunBg, borderRadius: 24, padding: 20 }}>
                <Ionicons name="notifications-outline" size={34} color={colors.amberText} />
                <Text style={[s.h2, { textAlign: 'center' }]}>Not in stock nearby right now</Text>
                <Text style={[s.muted, { textAlign: 'center' }]}>We'll tell you as soon as a pharmacy restocks it.</Text>
                {features.restock_alerts !== false && (alertSet
                  ? <Badge label="We'll notify you" tone="green" />
                  : <Button title="Notify me when available" icon="notifications-outline" onPress={notify} />)}
                <Button title="Search for an alternative" variant="ghost" onPress={() => router.push('/(tabs)/search')} />
              </View>
            ) : (
              <View style={[s.rowBetween, { marginTop: 4 }]}>
                <Text style={s.h2}>Where to buy</Text>
                <View style={[s.row, { gap: 6 }]}>
                  <Chip label="Nearest" active={sort === 'distance'} onPress={() => setSort('distance')} />
                  <Chip label="Cheapest" active={sort === 'price'} onPress={() => setSort('price')} />
                </View>
              </View>
            )}

            {data.pharmacies.length === 0 && data.available && <Empty title="No pharmacies yet" />}
            <View>
              {data.pharmacies.map((row, idx) => {
                const out = row.stock === 'Out of stock';
                const best = !out && row.price === data.cheapest;
                const nearest = idx === 0 && sort === 'distance' && !out;
                const time = row.pharmacy.offersDelivery ? eta(row.pharmacy.distanceKm) : null;
                return (
                  <View key={row.inventoryId} style={[{ paddingVertical: 16, gap: 12 }, idx > 0 && { borderTopWidth: 1, borderTopColor: colors.line }, out && { opacity: 0.55 }]}>
                    <Pressable onPress={() => router.push(`/pharmacy/${row.pharmacy.id}`)} style={[s.row, { gap: 12 }]}>
                      <ProfilePic imageId={row.pharmacy.logoImageId} label={row.pharmacy.name} size={52} round={false} icon="storefront" />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={s.h3} numberOfLines={1}>{row.pharmacy.name}</Text>
                        <Text style={s.muted} numberOfLines={1}>{[km(row.pharmacy.distanceKm), row.pharmacy.area, time, !row.pharmacy.offersDelivery ? 'Pickup only' : null].filter(Boolean).join('  ·  ')}</Text>
                        <View style={[s.row, { gap: 6 }]}>
                          {best && <Badge label="Best price" tone="green" />}
                          {nearest && <Badge label="Nearest" tone="blue" />}
                          {row.stock !== 'Available' && <Badge label={row.stock === 'Low stock' ? 'Few left' : 'Out of stock'} />}
                        </View>
                      </View>
                      <View style={{ alignItems: 'flex-end', maxWidth: 150 }}><Price line={row} size={18} /></View>
                    </Pressable>
                    {!out && (
                      <View style={[s.row, { gap: 8 }]}>
                        {row.imageId && row.imageId !== med.imageId && (
                          <Pressable onPress={() => setViewing({ id: row.imageId!, title: `${med.name} at ${row.pharmacy.name}`, credit: row.imageCredit })} accessibilityLabel="See their pack">
                            <MedicineIcon name={med.name} imageId={row.imageId} size={44} radius={12} />
                          </Pressable>
                        )}
                        <Button title={`Add to cart`} icon="add" small onPress={() => add(row)} style={{ flex: 1 }} />
                        <Button title="Pharmacy" variant="secondary" small onPress={() => router.push(`/pharmacy/${row.pharmacy.id}`)} style={{ flex: 1 }} />
                      </View>
                    )}
                    <Text style={[s.hint, { marginTop: -4 }]}>Stock updated {timeAgo(row.stockUpdatedAt)}</Text>
                  </View>
                );
              })}
            </View>
            {pins.length > 1 && <PharmacyMap pins={pins} me={coords.source !== 'default' ? coords : null} height={190} onPressPin={(pid) => router.push(`/pharmacy/${pid}`)} />}
          </View>
        </ScrollView>
      )}
      <PhotoViewer imageId={viewing?.id ?? null} title={viewing?.title} credit={viewing?.credit} onClose={() => setViewing(null)} />
      <CartBar bottom={insets.bottom + 16} />
    </View>
  );
}

const roundBtn = () => ({ width: 42, height: 42, borderRadius: 21, backgroundColor: colors.surface, alignItems: 'center' as const, justifyContent: 'center' as const });
const pill = () => ({ backgroundColor: colors.tint2, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 });
