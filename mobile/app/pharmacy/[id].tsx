import { useEffect, useState } from 'react';
import { Image, Linking, Platform, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../../components/Text';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Badge, Button, Chip, ErrorBox, Header, Loading, s } from '../../components/ui';
import { CartBar } from '../../components/cards';
import MedicineIcon from '../../components/MedicineIcon';
import { PhotoViewer, ProfilePic } from '../../components/Photo';
import PharmacyMap from '../../components/PharmacyMap';
import { api, imageUrl, type PharmacySummary, type StockLine } from '../../lib/api';
import { useApi, useSession } from '../../lib/session';
import { colors, coverColor, eta, km, money, timeAgo, font } from '../../lib/theme';
import { confirmBox } from '../../lib/dialog';

type Resp = { pharmacy: PharmacySummary & { completedOrders: number; lastStockUpdate: string | null }; stock: StockLine[] };

/** Pharmacy details, location, contact and full stock list with prices. */
export default function PharmacyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { q, coords, cart, addToCart, setQty, patient } = useSession();
  const insets = useSafeAreaInsets();
  const [filter, setFilter] = useState('');
  const [cat, setCat] = useState('All');
  const [fav, setFav] = useState(false);
  const [viewing, setViewing] = useState<{ id: number; title: string; credit?: string | null } | null>(null);
  const { data, loading, error } = useApi<Resp>(`/pharmacies/${id}?${q}`, [id, q]);

  useEffect(() => {
    if (!patient) return;
    api.get('/patient/favorites').then((r) => setFav(r.pharmacyIds.includes(Number(id)))).catch(() => {});
  }, [id, patient]);
  const toggleFav = async () => { setFav(!fav); try { fav ? await api.del(`/patient/favorites/${id}`) : await api.put(`/patient/favorites/${id}`); } catch { setFav(fav); } };

  if (loading && !data) return <SafeAreaView style={s.screen}><Header title="Pharmacy" /><Loading /></SafeAreaView>;
  if (error || !data) return <SafeAreaView style={s.screen}><Header title="Pharmacy" /><View style={s.pad}><ErrorBox text={error || 'Not found'} /></View></SafeAreaView>;
  const p = data.pharmacy;
  const stock = data.stock.filter((x) => !filter || x.medicine.name.toLowerCase().includes(filter.toLowerCase()));
  const inCart = (mid: number) => (cart?.pharmacy.id === p.id ? cart.items.find((i) => i.medicineId === mid)?.quantity ?? 0 : 0);
  const cartCount = cart?.pharmacy.id === p.id ? cart.items.reduce((n, i) => n + i.quantity, 0) : 0;

  const directions = () => {
    const dest = `${p.lat},${p.lng}`;
    const url = Platform.select({
      ios: `http://maps.apple.com/?daddr=${dest}`,
      android: `google.navigation:q=${dest}`,
      default: `https://www.google.com/maps/dir/?api=1&destination=${dest}`,
    })!;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${dest}`));
  };
  const add = (line: StockLine) => {
    const go = () => addToCart(p, { medicineId: line.medicine.id, name: line.medicine.name, strength: line.medicine.strength, price: line.price, imageId: line.imageId, requiresPrescription: !!line.medicine.requiresPrescription });
    if (cart && cart.pharmacy.id !== p.id) confirmBox('Start a new cart?', `Your cart has items from ${cart.pharmacy.name}. Orders are placed with one pharmacy at a time.`, go);
    else go();
  };

  const cats = ['All', ...Array.from(new Set(data.stock.map((x) => x.medicine.category).filter(Boolean) as string[]))];
  const shown = stock.filter((x) => cat === 'All' || x.medicine.category === cat);
  const cover = imageUrl(p.coverImageId);
  const time = p.offersDelivery ? eta(p.distanceKm) : null;

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ paddingBottom: cartCount ? 120 : 40 }} stickyHeaderIndices={[2]}>
        {/* Cover */}
        <View style={{ height: 210 + insets.top, backgroundColor: p.brandColor || coverColor(p.id) }}>
          {cover ? <Image source={{ uri: cover }} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityLabel={`${p.name} cover photo`} /> : (
            <MaterialCommunityIcons name="storefront-outline" size={120} color="rgba(255,255,255,0.12)" style={{ position: 'absolute', right: 20, bottom: 30 }} />
          )}
          <View style={{ position: 'absolute', top: insets.top + 8, left: 14, right: 14, flexDirection: 'row', justifyContent: 'space-between' }}>
            <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={roundBtn()} accessibilityLabel="Back"><Ionicons name="arrow-back" size={22} color={colors.text} /></Pressable>
            <Pressable onPress={toggleFav} style={roundBtn()} accessibilityLabel="Save pharmacy"><Ionicons name={fav ? 'heart' : 'heart-outline'} size={22} color={fav ? colors.red : colors.text} /></Pressable>
          </View>
        </View>

        {/* Name, quick facts, contact */}
        <View style={{ marginTop: -28, backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 18, paddingTop: 18, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ marginTop: -46, borderRadius: 20, borderWidth: 4, borderColor: colors.surface, backgroundColor: colors.surface }}>
              <ProfilePic imageId={p.logoImageId} label={p.name} size={72} round={false} icon="storefront" />
            </View>
            <View style={{ flex: 1 }} />
          </View>
          <View style={{ gap: 4 }}>
            <Text style={s.h1}>{p.name}</Text>
            <Text style={s.muted}>{p.address}{p.area ? `, ${p.area}` : ''}, {p.city}</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {time && <Fact icon="time-outline" text={time} />}
            <Fact icon={p.offersDelivery ? 'bicycle-outline' : 'storefront-outline'} text={p.offersDelivery ? (p.deliveryFee ? `Delivery ${money(p.deliveryFee)}` : 'Free delivery') : 'Pickup only'} />
            {p.distanceKm !== null && <Fact icon="navigate-outline" text={km(p.distanceKm)} />}
            <Fact icon="checkmark-done-outline" text={`${p.completedOrders} orders`} />
          </ScrollView>
          {p.bio && <Text style={[s.body, { color: colors.muted }]}>{p.bio}</Text>}
          {p.openingHours && <View style={[s.row, { gap: 8 }]}><Ionicons name="time-outline" size={16} color={colors.green3} /><Text style={[s.body, { fontSize: 14, flex: 1 }]}>{p.openingHours}</Text></View>}
          <View style={[s.row, { gap: 8 }]}>
            <Button title="Call" icon="call" small variant="secondary" onPress={() => Linking.openURL(`tel:${p.phone}`)} style={{ flex: 1 }} />
            {p.whatsapp && <Button title="WhatsApp" icon="logo-whatsapp" small variant="secondary" onPress={() => Linking.openURL(`https://wa.me/${p.whatsapp!.replace(/\D/g, '')}`)} style={{ flex: 1 }} />}
            {p.lat && <Button title="Directions" icon="navigate" small variant="secondary" onPress={directions} style={{ flex: 1 }} />}
          </View>
          {p.lat && p.lng && <PharmacyMap pins={[{ id: p.id, lat: p.lat, lng: p.lng, title: p.name }]} me={coords.source !== 'default' ? coords : null} height={140} />}
          <Text style={[s.hint, { marginBottom: 4 }]}>Stock updated {timeAgo(p.lastStockUpdate) || 'recently'}</Text>
        </View>

        {/* Sticky: search + category tabs */}
        <View style={{ backgroundColor: colors.surface, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 10, gap: 10, borderBottomWidth: 1, borderBottomColor: colors.line }}>
          <View style={s.inputWrap}>
            <Ionicons name="search" size={18} color={colors.muted} />
            <TextInput value={filter} onChangeText={setFilter} placeholder={`Search ${p.name}`} placeholderTextColor={colors.placeholder} style={[s.input, { paddingVertical: 12 }]} />
          </View>
          {cats.length > 2 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {cats.map((c) => <Chip key={c} label={c} active={cat === c} onPress={() => setCat(c)} />)}
            </ScrollView>
          )}
        </View>

        {/* Menu-style list: text on the left, photo with add button on the right */}
        <View style={{ paddingHorizontal: 18 }}>
          {shown.length === 0 && <Text style={[s.muted, { paddingVertical: 24, textAlign: 'center' }]}>No matching medicines.</Text>}
          {shown.map((line, i) => {
            const out = line.stock === 'Out of stock';
            const qty = inCart(line.medicine.id);
            return (
              <View key={line.inventoryId} style={[{ flexDirection: 'row', gap: 14, paddingVertical: 16, alignItems: 'center' }, i > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={[s.h3, out && { color: colors.muted }]}>{line.medicine.name} <Text style={{ fontFamily: font.medium, color: colors.muted }}>{line.medicine.strength}</Text></Text>
                  <Text style={s.muted} numberOfLines={1}>{[line.medicine.form, line.medicine.requiresPrescription ? 'Prescription needed' : null].filter(Boolean).join(' · ')}</Text>
                  <View style={[s.row, { gap: 8, marginTop: 2 }]}>
                    <Text style={{ fontFamily: font.heavy, fontSize: 16, color: out ? colors.muted : colors.text }}>{money(line.price)}</Text>
                    {line.stock !== 'Available' && <Badge label={line.stock === 'Low stock' ? 'Few left' : 'Out of stock'} tone={line.stock === 'Low stock' ? 'amber' : 'red'} />}
                  </View>
                </View>
                <View>
                  <Pressable disabled={!line.imageId} onPress={() => line.imageId && setViewing({ id: line.imageId, title: `${line.medicine.name} ${line.medicine.strength}`, credit: line.imageCredit })} style={out && { opacity: 0.5 }}>
                    <MedicineIcon name={line.medicine.name} imageId={line.imageId} form={line.medicine.form} size={96} radius={18} />
                  </Pressable>
                  {!out && (qty ? (
                    <View style={[stepWrap(), { right: -4 }]}>
                      <Pressable onPress={() => setQty(line.medicine.id, qty - 1)} hitSlop={6} accessibilityLabel="One less"><Ionicons name={qty === 1 ? 'trash-outline' : 'remove'} size={18} color="#fff" /></Pressable>
                      <Text style={{ color: '#fff', fontFamily: font.heavy, minWidth: 16, textAlign: 'center' }}>{qty}</Text>
                      <Pressable onPress={() => setQty(line.medicine.id, qty + 1)} hitSlop={6} accessibilityLabel="One more"><Ionicons name="add" size={18} color="#fff" /></Pressable>
                    </View>
                  ) : (
                    <Pressable onPress={() => add(line)} style={addBtn()} accessibilityLabel={`Add ${line.medicine.name}`}><Ionicons name="add" size={22} color={colors.accent} /></Pressable>
                  ))}
                </View>
              </View>
            );
          })}
          <Pressable onPress={() => router.push({ pathname: '/report', params: { pharmacyId: String(p.id), pharmacyName: p.name } })} style={{ paddingVertical: 18 }}>
            <Text style={[s.muted, { textAlign: 'center' }]}><Ionicons name="flag-outline" size={13} /> Wrong stock or price? Report it</Text>
          </Pressable>
        </View>
      </ScrollView>
      <PhotoViewer imageId={viewing?.id ?? null} title={viewing?.title} credit={viewing?.credit} onClose={() => setViewing(null)} />
      <CartBar bottom={insets.bottom + 16} />
    </View>
  );
}

const roundBtn = () => ({ width: 42, height: 42, borderRadius: 21, backgroundColor: colors.surface, alignItems: 'center' as const, justifyContent: 'center' as const, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 });
const addBtn = () => ({ position: 'absolute' as const, right: -4, bottom: -4, width: 38, height: 38, borderRadius: 19, backgroundColor: colors.surface, alignItems: 'center' as const, justifyContent: 'center' as const, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 });
const stepWrap = () => ({ position: 'absolute' as const, bottom: -4, height: 38, paddingHorizontal: 10, borderRadius: 19, backgroundColor: colors.green, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10 });

function Fact({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.tint2, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 }}><Ionicons name={icon} size={15} color={colors.accent} /><Text style={{ fontFamily: font.bold, fontSize: 13, color: colors.text }}>{text}</Text></View>;
}
