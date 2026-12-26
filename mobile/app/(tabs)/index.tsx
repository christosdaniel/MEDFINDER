import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View, useWindowDimensions } from 'react-native';
import { Text } from '../../components/Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { ErrorBox, Loading, Section, s } from '../../components/ui';
import MedicineIcon from '../../components/MedicineIcon';
import { CartBar, CategoryRail, MedicineTile, PharmacyCard } from '../../components/cards';
import { ProfilePic } from '../../components/Photo';
import PrescriptionEntry from '../../components/PrescriptionEntry';
import HomeScreenPrompt from '../../components/HomeScreenPrompt';
import { api, type MedicineSummary, type PharmacySummary, type StockLine } from '../../lib/api';
import { useApi, useSession } from '../../lib/session';
import { pickLocation } from '../../lib/pick';
import { colors, font, money } from '../../lib/theme';

type Home = {
  nearbyPharmacies: PharmacySummary[];
  otherPharmacies: PharmacySummary[];
  popularMedicines: MedicineSummary[];
  offers: (StockLine & { pharmacy: PharmacySummary })[];
};

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const width = Math.min(winW, 760);
  const { patient, q, coords, announcements, features, setPlace } = useSession();
  const { data, loading, error, reload } = useApi<Home>(`/home?${q}`, [q]);
  const [unread, setUnread] = useState(0);

  const loadUnread = useCallback(() => { api.get('/patient/notifications').then((r) => setUnread(r.unread)).catch(() => {}); }, []);
  useFocusEffect(loadUnread);
  useEffect(() => { const t = setInterval(loadUnread, 30000); return () => clearInterval(t); }, [loadUnread]);

  const where = coords.source === 'picked' ? coords.label || 'Chosen place' : coords.source === 'gps' ? 'Current location' : coords.source === 'profile' ? 'Saved address' : 'Accra';
  const changePlace = async () => { const p = await pickLocation({ purpose: 'home', start: coords }); if (p) setPlace(p); };
  const tileW = Math.round((width - 18 * 2 - 12 * 1.5) / 2.5); // two and a half tiles show, hinting at the scroll
  const pharmW = Math.round(width * 0.78);

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ paddingBottom: 110 }} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={reload} tintColor="#fff" />}>
        {/* Forest header: where we're looking, then the search bar */}
        <View style={{ backgroundColor: colors.green, paddingTop: insets.top + 10, paddingHorizontal: 18, paddingBottom: 22, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, gap: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Pressable onPress={changePlace} style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel="Change location">
              <Text style={{ color: '#9fd0b2', fontFamily: font.semibold, fontSize: 12 }}>Showing pharmacies near</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="location-sharp" size={16} color={colors.sun} />
                <Text style={{ color: '#fff', fontFamily: font.bold, fontSize: 16, flexShrink: 1 }} numberOfLines={1}>{where}</Text>
                <Ionicons name="chevron-down" size={16} color="#fff" />
              </View>
            </Pressable>
            <Pressable onPress={() => router.push('/notifications')} style={hdrBtn()} accessibilityLabel="Notifications">
              <Ionicons name="notifications-outline" size={22} color="#fff" />
              {unread > 0 && <View style={dot()}><Text style={{ color: colors.accent, fontSize: 10, fontFamily: font.heavy }}>{unread > 9 ? '9+' : unread}</Text></View>}
            </Pressable>
            <Pressable onPress={() => router.push('/(tabs)/profile')} accessibilityLabel="Profile">
              <ProfilePic imageId={patient?.avatarImageId} label={patient?.firstName || '?'} size={42} />
            </Pressable>
          </View>
          <Text style={{ color: '#fff', fontFamily: font.heavy, fontSize: 28, lineHeight: 32, letterSpacing: -0.6 }}>
            What do you need today{patient?.firstName ? `, ${patient.firstName}` : ''}?
          </Text>
          <Pressable onPress={() => router.push('/(tabs)/search')} accessibilityRole="search"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 15 }}>
            <Ionicons name="search" size={20} color={colors.accent} />
            <Text style={{ color: colors.muted, fontSize: 16, fontFamily: font.medium, flex: 1 }}>Search medicines or pharmacies</Text>
          </Pressable>
        </View>

        <View style={{ gap: 28, paddingTop: 20 }}>
          <HomeScreenPrompt />
          <PrescriptionEntry />
          <CategoryRail />

          {features.health_assistant && (
            <Pressable onPress={() => router.push('/assistant')} accessibilityRole="button" accessibilityLabel="Ask the health assistant"
              style={{ marginHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 22, padding: 16, backgroundColor: colors.tint }}>
              <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' }}>
                <MaterialCommunityIcons name="stethoscope" size={24} color="#fff" />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontFamily: font.bold, fontSize: 16, color: colors.text }}>Ask the health assistant</Text>
                <Text style={{ fontSize: 13, color: colors.muted }}>Questions about a medicine or how you feel? Get answers and where to buy.</Text>
              </View>
              <Ionicons name="chatbubble-ellipses-outline" size={22} color={colors.accent} />
            </Pressable>
          )}

          {features.maintenance_mode && <View style={{ paddingHorizontal: 18 }}><ErrorBox text="MedFinder is under maintenance. Ordering is paused for a short while." /></View>}

          {/* Banners: admin announcements, then a standing price-comparison tip */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={pharmW + 12} decelerationRate="fast" contentContainerStyle={{ gap: 12, paddingHorizontal: 18 }}>
            {announcements.map((a) => (
              <Banner key={a.id} width={pharmW} bg={colors.sunBg} fg={colors.text} sub={colors.amberText} icon="bullhorn-outline" title={a.title} body={a.body} />
            ))}
            <Banner width={pharmW} bg={colors.tint} fg={colors.green} sub={colors.green3} icon="scale-balance" title="Compare before you buy" body="See every pharmacy's price for the same medicine." onPress={() => router.push({ pathname: '/(tabs)/search', params: { q: 'Paracetamol' } })} />
          </ScrollView>

          {error && <View style={{ paddingHorizontal: 18 }}><ErrorBox text={error} /></View>}
          {loading && !data ? <Loading /> : data && (
            <>
              {data.offers.length > 0 && (
                <Rail title="In stock near you" action="See all" onAction={() => router.push('/(tabs)/search')}>
                  {data.offers.map((o) => <MedicineTile key={o.inventoryId} line={o} pharmacy={o.pharmacy} width={tileW} />)}
                </Rail>
              )}

              {data.nearbyPharmacies.length > 0 && (
                <Rail title="Pharmacies near you" action="See all" onAction={() => router.push('/(tabs)/pharmacies')} snap={pharmW + 16}>
                  {data.nearbyPharmacies.slice(0, 8).map((p) => <PharmacyCard key={p.id} p={p} width={pharmW} />)}
                </Rail>
              )}

              {data.popularMedicines.length > 0 && (
                <View style={{ paddingHorizontal: 18 }}>
                  <Section title="Popular in Ghana">
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                      {data.popularMedicines.slice(0, 6).map((m) => (
                        <Pressable key={m.id} onPress={() => router.push(`/medicine/${m.id}`)} style={{ width: (width - 36 - 12) / 2, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.tint2, borderRadius: 18, padding: 10 }}>
                          <MedicineIcon name={m.name} imageId={m.imageId} form={m.form} size={52} radius={14} />
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontFamily: font.bold, fontSize: 14, color: colors.text }} numberOfLines={1}>{m.name}</Text>
                            <Text style={{ fontFamily: font.medium, fontSize: 12, color: colors.muted }} numberOfLines={1}>{m.minPrice ? `from ${money(m.minPrice)}` : 'Out of stock'}</Text>
                          </View>
                        </Pressable>
                      ))}
                    </View>
                  </Section>
                </View>
              )}

              {data.otherPharmacies.length > 0 && (
                <View style={{ paddingHorizontal: 18 }}>
                  <Section title="More pharmacies">
                    <View style={{ gap: 22 }}>{data.otherPharmacies.slice(0, 6).map((p) => <PharmacyCard key={p.id} p={p} />)}</View>
                  </Section>
                </View>
              )}
            </>
          )}
        </View>
      </ScrollView>
      <CartBar />
    </View>
  );
}

function Rail({ title, action, onAction, snap, children }: { title: string; action?: string; onAction?: () => void; snap?: number; children: React.ReactNode }) {
  return (
    <View style={{ gap: 14 }}>
      <View style={[s.rowBetween, { paddingHorizontal: 18 }]}>
        <Text style={s.h2}>{title}</Text>
        {action && <Pressable onPress={onAction} hitSlop={8} style={{ backgroundColor: colors.tint2, width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={`${action}: ${title}`}><Ionicons name="arrow-forward" size={18} color={colors.accent} /></Pressable>}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={snap} decelerationRate={snap ? 'fast' : 'normal'} contentContainerStyle={{ gap: snap ? 16 : 12, paddingHorizontal: 18 }}>
        {children}
      </ScrollView>
    </View>
  );
}

function Banner({ width, bg, fg, sub, icon, title, body, onPress }: { width: number; bg: string; fg: string; sub: string; icon: keyof typeof MaterialCommunityIcons.glyphMap; title: string; body: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={{ width, minHeight: 112, backgroundColor: bg, borderRadius: 22, padding: 18, paddingRight: 96, justifyContent: 'center', overflow: 'hidden' }}>
      <Text style={{ color: fg, fontFamily: font.heavy, fontSize: 18, lineHeight: 22, letterSpacing: -0.2 }} numberOfLines={2}>{title}</Text>
      <Text style={{ color: sub, fontFamily: font.medium, fontSize: 13, lineHeight: 18, marginTop: 4 }} numberOfLines={3}>{body}</Text>
      <MaterialCommunityIcons name={icon} size={92} color={fg} style={{ position: 'absolute', right: -6, bottom: -10, opacity: 0.14 }} />
    </Pressable>
  );
}

const hdrBtn = () => ({ width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center' as const, justifyContent: 'center' as const });
const dot = () => ({ position: 'absolute' as const, top: 5, right: 5, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: colors.sun, alignItems: 'center' as const, justifyContent: 'center' as const, paddingHorizontal: 3 });
