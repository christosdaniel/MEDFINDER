import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { Text } from '../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Button, Card, Chip, Empty, ErrorBox, Header, Input, s } from '../components/ui';
import { usePrefs } from '../lib/prefs';
import { api, type Rx, type SavedAddress, type StockLine } from '../lib/api';
import { PriceTag } from '../components/Price';
import { maybeAskAfterOrder } from '../lib/push';
import PrivateImage from '../components/PrivateImage';
import { addPrescription, type RxSource } from '../lib/prescriptions';
import MedicineIcon from '../components/MedicineIcon';
import { useSession } from '../lib/session';
import { pickLocation } from '../lib/pick';
import type { Picked } from '../lib/places';
import { getItem, setItem } from '../lib/storage';
import { colors, money, font } from '../lib/theme';
import { payOrder, type PayOptions } from '../lib/payments';

/** Choose pickup or delivery, payment, review and place the order. */
export default function Checkout() {
  const router = useRouter();
  const { cart, setQty, clearCart, patient, coords, features, setPrescription, startCart } = useSession();
  const { prefs } = usePrefs();
  const deliverable = !!cart?.pharmacy.offersDelivery && features.delivery !== false;
  const [method, setMethod] = useState<'pickup' | 'delivery'>(prefs.method === 'delivery' && deliverable ? 'delivery' : 'pickup');
  const [saved, setSaved] = useState<SavedAddress[]>([]);
  // Where the order goes: starts as the place chosen on Home, else the default saved address, else the phone's location.
  const [place, setPlaceTo] = useState<Picked | null>(
    coords.source === 'picked' ? { lat: coords.lat, lng: coords.lng, address: coords.address || '', label: coords.label || 'Chosen place' }
      : coords.source === 'gps' ? { lat: coords.lat, lng: coords.lng, address: '', label: 'Current location' } : null);
  const [directions, setDirections] = useState('');
  const [forWho, setForWho] = useState<'me' | 'other'>('me');
  const [rName, setRName] = useState('');
  const [rPhone, setRPhone] = useState('');
  const [recipients, setRecipients] = useState<{ name: string; phone: string }[]>([]);
  useEffect(() => {
    getItem(RECIPIENTS_KEY).then((v) => v && setRecipients(JSON.parse(v))).catch(() => {});
    api.get('/patient/addresses').then((r) => {
      setSaved(r.addresses);
      const def = r.addresses.find((a: SavedAddress) => a.isDefault && a.lat != null && a.lng != null);
      if (def && coords.source !== 'picked') setPlaceTo({ lat: def.lat!, lng: def.lng!, address: def.address, label: def.label });
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const choosePlace = async (a?: SavedAddress) => {
    if (a && a.lat != null && a.lng != null) { setPlaceTo({ lat: a.lat, lng: a.lng, address: a.address, label: a.label }); return; }
    const p = await pickLocation({ purpose: 'delivery', start: place && !place.noPin ? place : null, addressId: a?.id });
    if (p) setPlaceTo(p);
  };
  // Prices can change after items go in the cart (a sale ends, a card expires): show what will be charged.
  const [pricesChanged, setPricesChanged] = useState(false);
  const priceCheckFor = cart?.pharmacy.id;
  useEffect(() => {
    if (!cart) return;
    api.get<{ stock: StockLine[] }>(`/pharmacies/${cart.pharmacy.id}`).then(({ stock }) => {
      let changed = false;
      const items = cart.items.map((i) => {
        const l = stock.find((x) => x.medicine.id === i.medicineId);
        if (!l || (l.price === i.price && (l.tag ?? null) === (i.tag ?? null))) return i;
        changed = true;
        return { ...i, price: l.price, was: l.was ?? null, tag: l.tag ?? null };
      });
      if (changed) { startCart(cart.pharmacy, items, cart.prescriptionId ?? null); setPricesChanged(true); }
    }).catch(() => {});
  }, [priceCheckFor]); // eslint-disable-line react-hooks/exhaustive-deps
  const [payment, setPayment] = useState<'cash' | 'momo' | 'online'>('cash');
  const [opts, setOpts] = useState<PayOptions | null>(null);
  const chosePay = useRef(false); // the patient tapped a way to pay
  const pharmacyId = cart?.pharmacy.id;
  useEffect(() => {
    if (!pharmacyId) return;
    let live = true;
    api.get<PayOptions>(`/patient/payments/options?pharmacyId=${pharmacyId}&method=${method}`)
      .then((o) => {
        if (!live) return;
        setOpts(o);
        // Paying in the app is the default; keep the patient's own choice while it is still allowed.
        setPayment((cur) => {
          const allowed = cur === 'online' ? o.online : o.cash;
          if (!chosePay.current || !allowed) return o.online ? 'online' : 'cash';
          return cur;
        });
      })
      .catch(() => live && setOpts({ online: false, cash: true, cashText: method === 'delivery' ? 'Pay on delivery' : 'Pay at pickup' }));
    return () => { live = false; };
  }, [pharmacyId, method]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!cart) {
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Your cart" />
        <Empty icon="cart-outline" title="Your cart is empty" text="Find a medicine and add it from a pharmacy." action={<Button title="Search medicines" onPress={() => router.replace('/(tabs)/search')} />} />
      </SafeAreaView>
    );
  }
  const p = cart.pharmacy;
  const canDeliver = p.offersDelivery && features.delivery !== false;
  const subtotal = cart.items.reduce((t, i) => t + i.price * i.quantity, 0);
  const fee = method === 'delivery' ? p.deliveryFee : 0;
  const noWayToPay = !!opts && !opts.online && !opts.cash;
  const radius = p.deliveryRadiusKm || 0;
  const away = place && !place.noPin && p.lat != null && p.lng != null ? km(p.lat, p.lng, place.lat, place.lng) : null;
  const tooFar = method === 'delivery' && radius > 0 && away != null && away > radius;
  const address = [place?.address || place?.label, directions.trim()].filter(Boolean).join(' · ');
  const someoneElse = forWho === 'other';

  const placeOrder = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post('/patient/orders', {
        pharmacyId: p.id,
        method,
        deliveryAddress: method === 'delivery' ? address : undefined,
        // The pin confirmed in the picker (none when the address was typed without a location).
        deliveryLat: method === 'delivery' && place && !place.noPin ? place.lat : undefined,
        deliveryLng: method === 'delivery' && place && !place.noPin ? place.lng : undefined,
        recipientName: someoneElse ? rName.trim() : undefined,
        recipientPhone: someoneElse ? rPhone.trim() : undefined,
        paymentMethod: payment,
        note: note || undefined,
        items: cart.items.map((i) => ({ medicineId: i.medicineId, quantity: i.quantity })),
        prescriptionId: cart.prescriptionId ?? undefined,
      });
      if (someoneElse) {
        const next = [{ name: rName.trim(), phone: rPhone.trim() }, ...recipients.filter((x) => x.phone !== rPhone.trim())].slice(0, 5);
        setItem(RECIPIENTS_KEY, JSON.stringify(next)).catch(() => {});
      }
      clearCart();
      if (payment === 'online') {
        // If the patient closes the payment page, the order page offers "Pay now" again.
        await payOrder(r.order.id).catch(() => {});
      }
      router.replace({ pathname: '/order/[id]', params: { id: String(r.order.id), placed: '1' } });
      maybeAskAfterOrder().catch(() => {}); // offer notifications for this order's updates
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
      <Header title="Checkout" subtitle={p.name} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 30 }]} keyboardShouldPersistTaps="handled">
          <Card style={{ gap: 4, paddingVertical: 6 }}>
            {cart.items.map((i, idx) => (
              <View key={i.medicineId} style={[s.row, { paddingVertical: 10 }, idx > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}>
                <MedicineIcon name={i.name} imageId={i.imageId} size={44} />
                <View style={{ flex: 1 }}><Text style={s.h3}>{i.name} <Text style={s.muted}>{i.strength}</Text></Text><View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}><Text style={s.muted}>{money(i.price)} each</Text>{i.was != null && <Text style={[s.muted, { textDecorationLine: 'line-through', fontSize: 12 }]}>{money(i.was)}</Text>}<PriceTag tag={i.tag} /></View></View>
                <View style={[s.row, { gap: 6 }]}>
                  <Pressable onPress={() => setQty(i.medicineId, i.quantity - 1)} style={step()}><Ionicons name={i.quantity === 1 ? 'trash-outline' : 'remove'} size={16} color={colors.accent} /></Pressable>
                  <Text style={{ fontFamily: font.bold, minWidth: 18, textAlign: 'center' }}>{i.quantity}</Text>
                  <Pressable onPress={() => setQty(i.medicineId, i.quantity + 1)} style={step()}><Ionicons name="add" size={16} color={colors.accent} /></Pressable>
                </View>
              </View>
            ))}
            <Pressable onPress={() => router.push(`/pharmacy/${p.id}`)} style={{ paddingVertical: 10 }}><Text style={{ color: colors.green3, fontFamily: font.semibold }}>+ Add more from {p.name}</Text></Pressable>
          </Card>

          {cart.items.some((i) => i.requiresPrescription) && <AttachPrescription selected={cart.prescriptionId ?? null} onChange={setPrescription} />}

          {pricesChanged && (
            <View style={{ flexDirection: 'row', gap: 10, backgroundColor: colors.sunBg, borderRadius: 14, padding: 12 }}>
              <Ionicons name="pricetag-outline" size={18} color={colors.amberText} />
              <Text style={{ flex: 1, color: colors.amberText }}>Prices changed since you added these items. You'll pay the prices shown.</Text>
            </View>
          )}
          <Text style={s.h3}>Who is this for?</Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Option active={!someoneElse} icon="person-outline" title="Me" sub={patient ? `${patient.firstName} ${patient.lastName}` : 'Your account'} onPress={() => setForWho('me')} />
            <Option active={someoneElse} icon="people-outline" title="Someone else" sub="We'll tell the pharmacy" onPress={() => setForWho('other')} />
          </View>
          {someoneElse && (
            <View style={{ gap: 10 }}>
              {recipients.length > 0 && (
                <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
                  {recipients.map((x) => <Chip key={x.phone} label={x.name} icon="person-outline" active={rPhone === x.phone && rName === x.name} onPress={() => { setRName(x.name); setRPhone(x.phone); }} />)}
                </View>
              )}
              <Input label="Their name" icon="person-outline" value={rName} onChangeText={setRName} placeholder="e.g. Ama Mensah" maxLength={60} />
              <Input label="Their phone number" icon="call-outline" value={rPhone} onChangeText={setRPhone} placeholder="e.g. 024 123 4567" keyboardType="phone-pad" maxLength={20}
                hint="The pharmacy and rider call this number. Let them know you're sharing it." />
            </View>
          )}

          <Text style={s.h3}>How do you want to get it?</Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Option active={method === 'pickup'} icon="storefront-outline" title="Pickup" sub="Collect at the pharmacy" onPress={() => setMethod('pickup')} />
            <Option active={method === 'delivery'} icon="bicycle-outline" title="Delivery" sub={canDeliver ? `Fee ${money(p.deliveryFee)}` : 'Not available'} disabled={!canDeliver} onPress={() => setMethod('delivery')} />
          </View>
          {method === 'pickup' ? (
            <Card style={[s.row, { alignItems: 'flex-start' }]}><Ionicons name="location-outline" size={20} color={colors.green3} /><View style={{ flex: 1 }}><Text style={s.h3}>{p.name}</Text><Text style={s.muted}>{p.address}{p.area ? `, ${p.area}` : ''}</Text>{p.openingHours && <Text style={s.muted}>{p.openingHours}</Text>}</View></Card>
          ) : (
            <View style={{ gap: 10 }}>
            {saved.length > 0 && (
              <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
                {saved.map((a) => <Chip key={a.id} label={a.label} icon={a.label.toLowerCase() === 'work' ? 'briefcase-outline' : 'home-outline'} active={!!place && place.label === a.label && place.address === a.address} onPress={() => choosePlace(a)} />)}
              </View>
            )}
            <Card onPress={() => choosePlace()} style={[s.row, { alignItems: 'flex-start' }]}>
              <Ionicons name="location-outline" size={20} color={colors.green3} />
              <View style={{ flex: 1 }}>
                {place ? (<><Text style={s.h3} numberOfLines={1}>{place.label}</Text>{!!place.address && place.address !== place.label && <Text style={s.muted} numberOfLines={2}>{place.address}</Text>}</>)
                  : <Text style={s.h3}>Choose the delivery location</Text>}
              </View>
              <Text style={{ color: colors.green3, fontFamily: font.bold }}>{place ? 'Change' : 'Choose'}</Text>
            </Card>
            {tooFar && <ErrorBox text={`${p.name} doesn't deliver that far (${Math.round(away!)} km away, it delivers up to ${radius} km). Choose pickup or another pharmacy.`} />}
            <Input label="House number, landmark or directions for the rider" icon="home-outline" value={directions} onChangeText={setDirections} placeholder="e.g. Blue gate opposite the Total station" multiline maxLength={200} />
            </View>
          )}

          <Text style={s.h3}>How do you want to pay?</Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {opts?.online && <Option active={payment === 'online'} icon="phone-portrait-outline" title="Pay now in the app" sub="Mobile Money or card" onPress={() => { chosePay.current = true; setPayment('online'); }} />}
            {(!opts || opts.cash) && <Option active={payment === 'cash'} icon="cash-outline" title={method === 'pickup' ? 'Cash at pickup' : 'Cash on delivery'} sub={method === 'pickup' ? 'Pay at the counter' : "Pay the pharmacy's rider"} onPress={() => { chosePay.current = true; setPayment('cash'); }} />}
            {/* The old "pay the pharmacy by MoMo" stays only where paying in the app isn't on yet. */}
            {opts && !opts.online && opts.cash && features.momo_payments !== false && <Option active={payment === 'momo'} icon="phone-portrait-outline" title="Mobile Money" sub="Pay the pharmacy by MoMo" onPress={() => { chosePay.current = true; setPayment('momo'); }} />}
          </View>
          {noWayToPay && <ErrorBox text="Delivery isn't available from this pharmacy yet. Choose pickup." />}
          {payment === 'online' && <Text style={[s.muted, { fontSize: 12 }]}>You'll pay on Paystack's secure page. MedFinder never sees your card details or MoMo PIN.</Text>}
          <Input label="Note for the pharmacy (optional)" value={note} onChangeText={setNote} placeholder="e.g. I'll come after 5pm" />

          <Card style={{ gap: 8 }}>
            <Row label="Subtotal" value={money(subtotal)} />
            {method === 'delivery' && <Row label="Delivery fee" value={money(fee)} />}
            <View style={s.divider} />
            <Row label="Total" value={money(subtotal + fee)} bold />
          </Card>
          {!!error && <ErrorBox text={error} />}
          <Button title={payment === 'online' ? `Pay ${money(subtotal + fee)} now` : `Place order · ${money(subtotal + fee)}`} onPress={placeOrder} loading={busy} disabled={features.maintenance_mode || noWayToPay || !opts || (method === 'delivery' && (!place || address.trim().length < 5 || tooFar)) || (someoneElse && (rName.trim().length < 2 || rPhone.replace(/\D/g, '').length < 9))} />
          <Text style={[s.muted, { textAlign: 'center', fontSize: 12 }]}>The pharmacy confirms your order and you'll get updates here. The pharmacist checks prescription medicines before preparing your order.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const RECIPIENTS_KEY = 'mf_recipients';
/** Straight-line distance in km (same rule the server checks). */
function km(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const step = () => ({ width: 30, height: 30, borderRadius: 8, borderWidth: 1, borderColor: colors.line, alignItems: 'center' as const, justifyContent: 'center' as const });

function Option({ active, icon, title, sub, onPress, disabled }: { active: boolean; icon: keyof typeof Ionicons.glyphMap; title: string; sub: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[s.card, { flex: 1, gap: 6, padding: 14 }, active && { borderColor: colors.green2, backgroundColor: colors.tint2, borderWidth: 2 }, disabled && { opacity: 0.45 }]}>
      <Ionicons name={icon} size={22} color={active ? colors.green : colors.muted} />
      <Text style={s.h3}>{title}</Text>
      <Text style={[s.muted, { fontSize: 12 }]}>{sub}</Text>
    </Pressable>
  );
}
function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return <View style={s.rowBetween}><Text style={bold ? s.h3 : s.muted}>{label}</Text><Text style={bold ? [s.h3, { color: colors.accent }] : s.body}>{value}</Text></View>;
}

/** Optional: attach a saved prescription or add one. Ordering works without it. */
function AttachPrescription({ selected, onChange }: { selected: number | null; onChange: (id: number | null) => void }) {
  const [saved, setSaved] = useState<Rx[]>([]);
  const [busy, setBusy] = useState<RxSource | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/patient/prescriptions').then((r) => setSaved(r.prescriptions)).catch(() => {}); }, []);
  const add = async (source: RxSource) => {
    setBusy(source); setError('');
    try { const rx = await addPrescription(source); if (rx) { setSaved((l) => [rx, ...l]); onChange(rx.id); } }
    catch (e: any) { setError(e.message); } finally { setBusy(null); }
  };
  const current = saved.find((p) => p.id === selected);
  return (
    <Card style={{ gap: 10 }}>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <Ionicons name="document-text-outline" size={20} color={colors.green3} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.h3}>Attach your prescription (optional)</Text>
          <Text style={[s.muted, { fontSize: 13 }]}>Some items need a prescription. Attaching it helps the pharmacy confirm faster. You can still order without it.</Text>
        </View>
      </View>
      {current ? (
        <View style={s.row}>
          <PrivateImage fileId={current.fileId} mime={current.mime} style={{ width: 44, height: 44, borderRadius: 10 }} />
          <Text style={{ flex: 1, fontFamily: font.semibold }}>{current.label || 'Prescription attached'}</Text>
          <Pressable onPress={() => onChange(null)} accessibilityLabel="Remove prescription"><Text style={{ color: colors.green3, fontFamily: font.semibold }}>Remove</Text></Pressable>
        </View>
      ) : (
        <>
          {saved.length > 0 && (
            <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
              {saved.slice(0, 4).map((p) => <Chip key={p.id} label={p.label || new Date(p.createdAt).toLocaleDateString()} icon="document-outline" onPress={() => onChange(p.id)} />)}
            </View>
          )}
          <View style={[s.row, { gap: 8 }]}>
            <Button title="Take photo" small icon="camera-outline" variant="secondary" onPress={() => add('camera')} loading={busy === 'camera'} disabled={!!busy} style={{ flex: 1 }} />
            <Button title="Upload" small icon="cloud-upload-outline" variant="secondary" onPress={() => add('pdf')} loading={busy === 'pdf'} disabled={!!busy} style={{ flex: 1 }} />
          </View>
        </>
      )}
      {!!error && <ErrorBox text={error} />}
    </Card>
  );
}
