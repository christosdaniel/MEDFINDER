import { Image, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import MedicineIcon from './MedicineIcon';
import { ProfilePic } from './Photo';
import { imageUrl, type PharmacySummary, type StockLine } from '../lib/api';
import { useSession } from '../lib/session';
import { colors, coverColor, eta, font, fontScale, isDark, km, money } from '../lib/theme';

/** Shortcuts on Home and Search. Each one searches the catalogue by category. */
export const CATEGORIES: { label: string; q: string; icon: keyof typeof MaterialCommunityIcons.glyphMap; bg: string }[] = [
  { label: 'Malaria', q: 'Antimalarial', icon: 'bug-outline', bg: '#e3f4ea' },
  { label: 'Pain & fever', q: 'Pain', icon: 'thermometer', bg: '#fff4dc' },
  { label: 'Antibiotics', q: 'Antibiotic', icon: 'pill', bg: '#e8f1fb' },
  { label: 'Cough & cold', q: 'Cough', icon: 'weather-windy', bg: '#eef0fb' },
  { label: 'Vitamins', q: 'Vitamins', icon: 'fruit-citrus', bg: '#fff1e6' },
  { label: 'Blood pressure', q: 'Blood pressure', icon: 'heart-pulse', bg: '#fdece7' },
  { label: 'Diabetes', q: 'Diabetes', icon: 'water-outline', bg: '#e6f5f3' },
  { label: 'Allergy', q: 'Allergy', icon: 'flower-pollen-outline', bg: '#f3eefb' },
];

export function CategoryRail() {
  const router = useRouter();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingHorizontal: 18 }}>
      {CATEGORIES.map((c) => (
        <Pressable key={c.label} onPress={() => router.push({ pathname: '/(tabs)/search', params: { q: c.q } })} style={{ width: Math.round(72 * Math.max(1, fontScale * 1.1)), alignItems: 'center', gap: 6 }} accessibilityRole="button">
          <View style={{ width: 64, height: 64, borderRadius: 22, backgroundColor: isDark ? colors.tint : c.bg, alignItems: 'center', justifyContent: 'center' }}>
            <MaterialCommunityIcons name={c.icon} size={30} color={colors.accent} />
          </View>
          <Text style={{ fontSize: 12, lineHeight: 15, fontFamily: font.semibold, color: colors.text, textAlign: 'center' }} numberOfLines={2}>{c.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** Big photo tile for one medicine at one pharmacy, with a quick-add button. */
export function MedicineTile({ line, pharmacy, width }: { line: StockLine; pharmacy: PharmacySummary; width: number }) {
  const router = useRouter();
  const { cart, addToCart } = useSession();
  const out = line.stock === 'Out of stock';
  const inCart = cart?.pharmacy.id === pharmacy.id ? cart.items.find((i) => i.medicineId === line.medicine.id)?.quantity ?? 0 : 0;
  const add = () => {
    if (cart && cart.pharmacy.id !== pharmacy.id) { router.push(`/pharmacy/${pharmacy.id}`); return; }
    addToCart(pharmacy, { medicineId: line.medicine.id, name: line.medicine.name, strength: line.medicine.strength, price: line.price, imageId: line.imageId, requiresPrescription: !!line.medicine.requiresPrescription });
  };
  return (
    <Pressable onPress={() => router.push(`/medicine/${line.medicine.id}`)} style={{ width, gap: 8 }} accessibilityRole="button">
      <View>
        <MedicineIcon name={line.medicine.name} imageId={line.imageId} form={line.medicine.form} size={width} radius={20} />
        {line.stock === 'Low stock' && <Tag text="Few left" bg={colors.sunBg} fg={colors.amberText} />}
        {!out && (
          <Pressable onPress={add} hitSlop={8} accessibilityLabel={`Add ${line.medicine.name} to cart`}
            style={{ position: 'absolute', right: 8, bottom: 8, height: 36, minWidth: 36, paddingHorizontal: inCart ? 10 : 0, borderRadius: 18, backgroundColor: inCart ? colors.green : '#fff', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 4, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 }}>
            {inCart ? <Text style={{ color: '#fff', fontFamily: font.heavy, fontSize: 14 }}>{inCart}</Text> : <Ionicons name="add" size={22} color={colors.accent} />}
          </Pressable>
        )}
      </View>
      <View style={{ gap: 1 }}>
        <Text style={{ fontFamily: font.heavy, fontSize: 16, color: colors.text }}>{money(line.price)}</Text>
        <Text style={{ fontFamily: font.semibold, fontSize: 14, color: colors.text }} numberOfLines={1}>{line.medicine.name} <Text style={{ color: colors.muted, fontFamily: font.medium }}>{line.medicine.strength}</Text></Text>
        <Text style={{ fontFamily: font.medium, fontSize: 12, color: colors.muted }} numberOfLines={1}>{pharmacy.name}{pharmacy.distanceKm !== null ? ` · ${km(pharmacy.distanceKm)}` : ''}</Text>
      </View>
    </Pressable>
  );
}

function Tag({ text, bg, fg }: { text: string; bg: string; fg: string }) {
  return <View style={{ position: 'absolute', left: 8, top: 8, backgroundColor: bg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 }}><Text style={{ color: fg, fontSize: 11, fontFamily: font.bold }}>{text}</Text></View>;
}

/** Pharmacy card with a cover strip, logo, delivery time and fee. */
export function PharmacyCard({ p, width }: { p: PharmacySummary; width?: number }) {
  const router = useRouter();
  const time = p.offersDelivery ? eta(p.distanceKm) : null;
  const cover = imageUrl(p.coverImageId);
  return (
    <Pressable onPress={() => router.push(`/pharmacy/${p.id}`)} style={{ width, gap: 10 }} accessibilityRole="button">
      <View style={{ height: 128, borderRadius: 20, backgroundColor: p.brandColor || coverColor(p.id), overflow: 'hidden' }}>
        {cover
          ? <Image source={{ uri: cover }} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} resizeMode="cover" accessibilityLabel={`${p.name} cover photo`} />
          : <CoverPattern />}
        {time && (
          <View style={{ position: 'absolute', right: 10, bottom: 10, backgroundColor: colors.surface, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Ionicons name="time-outline" size={13} color={colors.text} />
            <Text style={{ fontSize: 12, fontFamily: font.bold, color: colors.text }}>{time}</Text>
          </View>
        )}
        {!p.offersDelivery && (
          <View style={{ position: 'absolute', right: 10, bottom: 10, backgroundColor: colors.surface, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
            <Text style={{ fontSize: 12, fontFamily: font.bold, color: colors.text }}>Pickup</Text>
          </View>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <ProfilePic imageId={p.logoImageId} label={p.name} size={40} round={false} icon="storefront" />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: font.bold, fontSize: 16, color: colors.text }} numberOfLines={1}>{p.name}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {p.offersDelivery && <MaterialCommunityIcons name="moped-outline" size={14} color={colors.muted} />}
            <Text style={{ fontFamily: font.medium, fontSize: 13, color: colors.muted, flexShrink: 1 }} numberOfLines={1}>
              {[p.offersDelivery ? (p.deliveryFee ? money(p.deliveryFee) : 'Free delivery') : null, km(p.distanceKm), p.area].filter(Boolean).join('  ·  ')}
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

/** Soft cross pattern for pharmacies that have not uploaded a picture. */
function CoverPattern() {
  const crosses = [[18, 18, 28], [120, 46, 18], [210, 10, 34], [70, 78, 22], [260, 70, 20], [170, 92, 14]];
  return (
    <View style={{ flex: 1 }}>
      {crosses.map(([x, y, s], i) => (
        <MaterialCommunityIcons key={i} name="medical-bag" size={s} color="rgba(255,255,255,0.10)" style={{ position: 'absolute', left: x, top: y }} />
      ))}
      <MaterialCommunityIcons name="storefront-outline" size={46} color="rgba(255,255,255,0.85)" style={{ position: 'absolute', left: 16, bottom: 12 }} />
    </View>
  );
}

/** Floating "view cart" bar shown above the content wherever the cart has items. */
export function CartBar({ bottom = 16 }: { bottom?: number }) {
  const router = useRouter();
  const { cart } = useSession();
  const { width } = useWindowDimensions();
  if (!cart || cart.items.length === 0) return null;
  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const total = cart.items.reduce((t, i) => t + i.price * i.quantity, 0);
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom, alignItems: 'center', paddingHorizontal: 16 }}>
      <Pressable onPress={() => router.push('/checkout')} accessibilityRole="button" accessibilityLabel="View cart"
        style={({ pressed }) => [{ width: Math.min(width - 32, 560), flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.green, borderRadius: 999, paddingVertical: 12, paddingLeft: 12, paddingRight: 20, shadowColor: '#0b4a2e', shadowOpacity: 0.3, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8 }, pressed && { opacity: 0.92 }]}>
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.green2, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontFamily: font.heavy, fontSize: 15 }}>{count}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: '#fff', fontFamily: font.bold, fontSize: 16 }}>View cart</Text>
          <Text style={{ color: '#bfe3cd', fontFamily: font.medium, fontSize: 12 }} numberOfLines={1}>{cart.pharmacy.name}</Text>
        </View>
        <Text style={{ color: '#fff', fontFamily: font.heavy, fontSize: 16 }}>{money(total)}</Text>
      </Pressable>
    </View>
  );
}
