import { useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { Text } from '../../components/Text';
import { PriceTag } from '../../components/Price';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Badge, Button, Card, ErrorBox, Header, Loading, s } from '../../components/ui';
import { api, type Order } from '../../lib/api';
import MedicineIcon from '../../components/MedicineIcon';
import { ProfilePic } from '../../components/Photo';
import { openDirections } from '../../lib/directions';
import { useApi } from '../../lib/session';
import { colors, fmtDateTime, money, font } from '../../lib/theme';
import { confirmBox, show } from '../../lib/dialog';
import { RX_STATUS_TEXT } from '../../lib/prescriptions';
import { payOrder, verifyPayment, PAID_BY, REFUND_TEXT } from '../../lib/payments';

const PICKUP = ['pending', 'accepted', 'preparing', 'ready', 'completed'];
const DELIVERY = ['pending', 'accepted', 'preparing', 'out_for_delivery', 'completed'];
const LABEL: Record<string, string> = { pending: 'Order placed', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready for pickup', out_for_delivery: 'On the way', completed: 'Completed' };

/** Track an order (refreshes automatically while it's in progress). */
export default function OrderScreen() {
  const { id, placed } = useLocalSearchParams<{ id: string; placed?: string }>();
  const router = useRouter();
  const { data, loading, error, reload, setData } = useApi<{ order: Order }>(`/patient/orders/${id}`, [id]);
  const o = data?.order;
  const live = o && !['completed', 'cancelled', 'rejected'].includes(o.status);

  useEffect(() => {
    if (!live) return;
    const t = setInterval(reload, 15000);
    return () => clearInterval(t);
  }, [live, reload]);

  // Back from the payment page (web) or opened later: ask the server to check the payment once.
  const checked = useRef(false);
  useEffect(() => {
    if (!o || o.status !== 'awaiting_payment' || checked.current) return;
    checked.current = true;
    verifyPayment(o.id).then((order) => setData({ order })).catch(() => {});
  }, [o, setData]);
  const [paying, setPaying] = useState(false);
  const payNow = async () => {
    if (!o) return;
    setPaying(true);
    try { setData({ order: await payOrder(o.id) }); } catch (e: any) { show('Could not open the payment page', e.message); } finally { setPaying(false); }
  };

  const cancel = () => confirmBox('Cancel this order?', 'The pharmacy will be told you no longer need it.', async () => {
    try { const r = await api.post(`/patient/orders/${id}/cancel`); setData(r); } catch (e: any) { show('Could not cancel', e.message); }
  });

  if (loading && !o) return <SafeAreaView style={s.screen}><Header title="Order" /><Loading /></SafeAreaView>;
  if (error || !o) return <SafeAreaView style={s.screen}><Header title="Order" /><View style={s.pad}><ErrorBox text={error || 'Not found'} /></View></SafeAreaView>;

  const steps = o.method === 'delivery' ? DELIVERY : PICKUP;
  const failed = ['cancelled', 'rejected'].includes(o.status);
  const current = steps.indexOf(o.status);

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <Header title={`Order ${o.code}`} subtitle={fmtDateTime(o.createdAt)} back={!placed} right={placed ? <Button title="Done" variant="ghost" small onPress={() => router.replace('/(tabs)')} /> : undefined} />
      <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 40 }]}>
        {placed && o.status === 'pending' && (
          <View style={{ alignItems: 'center', gap: 8, paddingVertical: 10 }}>
            <View style={{ width: 70, height: 70, borderRadius: 35, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="checkmark" size={40} color={colors.green2} /></View>
            <Text style={s.h1}>Order placed!</Text>
            <Text style={[s.muted, { textAlign: 'center' }]}>{o.pharmacy.name} has received your order and will confirm it shortly.</Text>
          </View>
        )}

        {o.status === 'awaiting_payment' && (
          <Card style={{ gap: 10, borderColor: colors.amberText, borderWidth: 1.5 }}>
            <View style={[s.row, { gap: 8 }]}><Ionicons name="time-outline" size={20} color={colors.amberText} /><Text style={[s.h3, { color: colors.amberText }]}>Waiting for payment</Text></View>
            <Text style={s.muted}>{o.pharmacy.name} gets your order once it's paid. Unpaid orders are cancelled after 30 minutes.</Text>
            <Button title={`Pay ${money(o.total)} now`} icon="phone-portrait-outline" loading={paying} onPress={payNow} />
          </Card>
        )}

        <Card style={{ gap: 14 }}>
          <View style={s.rowBetween}><Text style={s.h3}>Status</Text><Badge label={o.statusText} tone={failed ? 'red' : o.status === 'completed' ? 'green' : 'blue'} /></View>
          {!!o.rx && RX_STATUS_TEXT[o.rx.status] && (
            <View style={[s.row, { gap: 8 }]}>
              <Ionicons name={o.rx.status === 'pending' ? 'time-outline' : 'shield-checkmark-outline'} size={18} color={o.rx.status === 'pending' ? colors.amberText : colors.green3} />
              <Text style={{ flex: 1, fontFamily: font.semibold, color: o.rx.status === 'pending' ? colors.amberText : colors.green3 }}>{RX_STATUS_TEXT[o.rx.status]}{o.rx.status === 'pending' && !o.rx.fileId ? ' (no prescription attached)' : ''}</Text>
            </View>
          )}
          {o.paidAt && (
            <View style={[s.row, { gap: 8 }]}>
              <Ionicons name="receipt-outline" size={18} color={colors.green3} />
              <Text style={{ flex: 1, color: colors.green3, fontFamily: font.semibold }}>Paid {money(o.total)} by {PAID_BY[o.paymentChannel || ''] || 'Mobile Money'} · {fmtDateTime(o.paidAt)}{o.paymentReference ? `\nRef ${o.paymentReference}` : ''}</Text>
            </View>
          )}
          {o.refundStatus && (
            <View style={[s.row, { gap: 8 }]}>
              <Ionicons name="arrow-undo-outline" size={18} color={o.refundStatus === 'refunded' ? colors.green3 : colors.amberText} />
              <Text style={{ flex: 1, fontFamily: font.semibold, color: o.refundStatus === 'refunded' ? colors.green3 : colors.amberText }}>{REFUND_TEXT[o.refundStatus]}</Text>
            </View>
          )}
          {o.status === 'awaiting_payment' ? null : failed ? (
            <View style={{ gap: 6 }}>
              <Text style={s.body}>{o.status === 'rejected' ? 'The pharmacy could not fill this order.' : 'This order was cancelled.'}</Text>
              {o.pharmacyNote && <Text style={s.muted}>Pharmacy note: {o.pharmacyNote}</Text>}
              <Button title="Find another pharmacy" variant="secondary" icon="search" onPress={() => router.push(`/medicine/${o.items[0].medicineId}`)} />
            </View>
          ) : steps.map((st, i) => {
            const done = i <= current;
            const ev = o.timeline.find((t) => t.status === st);
            return (
              <View key={st} style={[s.row, { alignItems: 'flex-start' }]}>
                <View style={{ alignItems: 'center' }}>
                  <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: done ? colors.green2 : '#fff', borderWidth: 2, borderColor: done ? colors.green2 : colors.line, alignItems: 'center', justifyContent: 'center' }}>
                    {done && <Ionicons name="checkmark" size={14} color="#fff" />}
                  </View>
                  {i < steps.length - 1 && <View style={{ width: 2, height: 26, backgroundColor: i < current ? colors.green2 : colors.line }} />}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[s.h3, !done && { color: colors.muted, fontFamily: font.medium }]}>{LABEL[st]}</Text>
                  {ev && <Text style={s.muted}>{fmtDateTime(ev.at)}{ev.note && ev.note !== LABEL[st] ? ` · ${ev.note}` : ''}</Text>}
                </View>
              </View>
            );
          })}
          {live && <Text style={[s.muted, { fontSize: 12 }]}>This page updates automatically.</Text>}
        </Card>

        <Card style={{ gap: 10 }}>
          <View style={s.row}><ProfilePic imageId={o.pharmacy.logoImageId} label={o.pharmacy.name} size={40} round={false} icon="storefront" /><Text style={[s.h3, { flex: 1 }]}>{o.pharmacy.name}</Text></View>
          <Text style={s.muted}>{o.pharmacy.address}{o.pharmacy.area ? `, ${o.pharmacy.area}` : ''}</Text>
          <View style={s.row}>
            <Button title="Call pharmacy" icon="call" small variant="secondary" style={{ flex: 1 }} onPress={() => Linking.openURL(`tel:${o.pharmacy.phone}`)} />
            {o.pharmacy.lat && <Button title="Directions" icon="navigate" small style={{ flex: 1 }} onPress={() => openDirections(o.pharmacy.lat!, o.pharmacy.lng!, o.pharmacy.name)} />}
          </View>
        </Card>

        <Card style={{ gap: 8 }}>
          <Text style={s.h3}>{o.method === 'delivery' ? 'Delivery to' : 'Pickup'}</Text>
          {o.recipient && <Text style={[s.body, { fontFamily: font.semibold }]}>For {o.recipient.name} · {o.recipient.phone}</Text>}
          <Text style={s.muted}>{o.method === 'delivery' ? o.deliveryAddress : 'Collect at the pharmacy'} · {o.paymentMethod === 'online' ? (o.paidAt ? 'Paid in the app' : 'Pay in the app') : o.paymentMethod === 'momo' ? 'Mobile Money' : 'Cash'}</Text>
          <View style={s.divider} />
          {o.items.map((i) => (
            <View key={i.medicineId} style={s.rowBetween}><View style={[s.row, { flex: 1 }]}><MedicineIcon name={i.name} imageId={i.imageId} size={36} /><View style={{ flex: 1, gap: 3 }}><Text style={s.body}>{i.name} {i.strength} × {i.quantity}</Text>{i.priceTag && <View style={[s.row, { gap: 6 }]}><PriceTag tag={i.priceTag} />{i.listPrice != null && <Text style={[s.muted, { fontSize: 12, textDecorationLine: 'line-through' }]}>{money(i.listPrice * i.quantity)}</Text>}</View>}</View></View><Text style={s.body}>{money(i.unitPrice * i.quantity)}</Text></View>
          ))}
          {o.deliveryFee > 0 && <View style={s.rowBetween}><Text style={s.muted}>Delivery fee</Text><Text style={s.body}>{money(o.deliveryFee)}</Text></View>}
          <View style={s.rowBetween}><Text style={s.h3}>Total</Text><Text style={[s.h3, { color: colors.accent }]}>{money(o.total)}</Text></View>
        </Card>

        {o.canCancel && <Button title="Cancel order" variant="danger" icon="close" onPress={cancel} />}
        <Button title="Report a problem" variant="ghost" icon="flag-outline" onPress={() => router.push({ pathname: '/report', params: { pharmacyId: String(o.pharmacy.id), pharmacyName: o.pharmacy.name, orderId: String(o.id) } })} />
      </ScrollView>
    </SafeAreaView>
  );
}
