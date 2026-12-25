// The location picker: drag the map under a fixed pin, search for a place, or pick a saved one.
// Opened with pickLocation() (lib/pick.ts); used by the Home header, checkout and saved addresses.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/Text';
import { Button, Header, Input, s } from '../components/ui';
import PickerMap, { hasMap } from '../components/PickerMap';
import { api, type SavedAddress } from '../lib/api';
import { finishPick, type PickPurpose } from '../lib/pick';
import { isUnavailable, newSession, places, type Picked, type Suggestion } from '../lib/places';
import { useSession } from '../lib/session';
import { colors, font } from '../lib/theme';

const TITLES: Record<PickPurpose, string> = { home: 'Choose location', delivery: 'Delivery location', address: 'Pin this address' };
// The search box sits inside its own rounded border; drop the browser's focus box on web.
const NO_OUTLINE = { outlineStyle: 'none' } as any;
const SEARCH_DOWN = "Search isn't working right now. Type the address below.";
// On Home a typed address can't move the pharmacy list (no pin), so point to places that have one.
const SEARCH_DOWN_HOME = "Search isn't working right now. Use your current location or a saved address.";

export default function LocationPicker() {
  const router = useRouter();
  const params = useLocalSearchParams<{ purpose?: PickPurpose; title?: string; lat?: string; lng?: string; addressId?: string }>();
  const purpose: PickPurpose = (params.purpose as PickPurpose) || 'home';
  const { coords, patient, recentPlaces, config } = useSession();
  const session = useMemo(newSession, []);
  const start = params.lat && params.lng ? { lat: Number(params.lat), lng: Number(params.lng) } : { lat: coords.lat, lng: coords.lng };

  const [mapOn, setMapOn] = useState(hasMap(config.mapsWebKey));
  const [center, setCenter] = useState(start);
  const [moveKey, setMoveKey] = useState(0);
  const [chosen, setChosen] = useState<Picked | null>(null);
  const [looking, setLooking] = useState(false);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Suggestion[] | null>(null);
  const [down, setDown] = useState(false);
  const [typed, setTyped] = useState('');
  const [saved, setSaved] = useState<SavedAddress[]>([]);
  const [pinFor, setPinFor] = useState<number | null>(params.addressId ? Number(params.addressId) : null);
  const skipNext = useRef<{ lat: number; lng: number } | null>(null);
  const done = useRef(false);

  useEffect(() => () => { if (!done.current) finishPick(null); }, []);
  useEffect(() => {
    if (!patient) return;
    api.get('/patient/addresses').then((r) => {
      setSaved(r.addresses);
      // Opened to pin a saved address: start by searching for its text.
      const a = params.addressId && r.addresses.find((x: SavedAddress) => x.id === Number(params.addressId));
      if (a && (a.lat == null || a.lng == null)) setQ(a.address);
    }).catch(() => {});
  }, [patient]); // eslint-disable-line react-hooks/exhaustive-deps

  // Address under the pin, once the map stops moving.
  const lookup = useCallback(async (lat: number, lng: number) => {
    setLooking(true);
    const r = await places.reverse(lat, lng);
    setLooking(false);
    if (isUnavailable(r)) { setChosen({ lat, lng, address: '', label: 'Pinned location' }); return; }
    setChosen({ lat, lng, address: r.address || '', label: r.short || (r.address ? r.address.split(',')[0] : 'Pinned location') });
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onCenterChange = useCallback((lat: number, lng: number) => {
    const s0 = skipNext.current;
    if (s0 && Math.abs(s0.lat - lat) < 1e-5 && Math.abs(s0.lng - lng) < 1e-5) return; // we just moved here ourselves
    skipNext.current = null;
    setCenter({ lat, lng });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => lookup(lat, lng), 500);
  }, [lookup]);
  useEffect(() => { if (!mapOn) return; lookup(start.lat, start.lng); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const moveTo = (p: Picked) => {
    setChosen(p); setCenter({ lat: p.lat, lng: p.lng }); skipNext.current = { lat: p.lat, lng: p.lng }; setMoveKey((k) => k + 1);
    setQ(''); setResults(null);
  };

  // Suggestions as the patient types (3+ letters).
  useEffect(() => {
    const text = q.trim();
    if (text.length < 3) { setResults(null); return; }
    const t = setTimeout(async () => {
      const r = await places.suggest(text, center, session);
      if (isUnavailable(r)) { setDown(true); setResults(null); return; }
      setDown(false); setResults(r);
    }, 350);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = async (sug: Suggestion) => {
    const d = await places.details(sug.placeId, session);
    if (isUnavailable(d)) { setDown(true); return; }
    moveTo({ lat: d.lat, lng: d.lng, address: d.address || [sug.main, sug.secondary].filter(Boolean).join(', '), label: sug.main });
  };
  const useMine = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const p: Picked = { lat: pos.coords.latitude, lng: pos.coords.longitude, address: '', label: 'Current location', current: true };
      moveTo(p);
      const r = await places.reverse(p.lat, p.lng);
      if (!isUnavailable(r)) setChosen({ ...p, address: r.address || '' });
    } catch { /* keep the map where it is */ }
  };
  const useSaved = (a: SavedAddress) => {
    if (a.lat != null && a.lng != null) { moveTo({ lat: a.lat, lng: a.lng, address: a.address, label: a.label }); return; }
    // No pin yet: search for it, and save the pin when confirmed.
    setPinFor(a.id); setQ(a.address);
  };

  const canType = purpose !== 'home';
  const confirm = async () => {
    let p = chosen;
    // Typed because search is down: we can't tell where that is, so it goes without a pin (the rider calls).
    if (canType && down && !mapOn && typed.trim().length >= 5) p = { lat: coords.lat, lng: coords.lng, address: typed.trim(), label: typed.trim().split(',')[0], noPin: true };
    if (!p) return;
    if (pinFor && patient && !p.current) await api.patch(`/patient/addresses/${pinFor}`, { lat: p.lat, lng: p.lng }).catch(() => {});
    done.current = true;
    finishPick(p);
    router.back();
  };

  const searching = q.trim().length >= 3;
  const quick = (
    <View style={{ gap: 2 }}>
      <Row icon="navigate" title="Use my current location" onPress={useMine} />
      {saved.map((a) => <Row key={a.id} icon={a.label.toLowerCase() === 'work' ? 'briefcase-outline' : 'home-outline'} title={a.label} sub={a.address} onPress={() => useSaved(a)} />)}
      {recentPlaces.map((p, i) => <Row key={`r${i}`} icon="time-outline" title={p.label} sub={p.address} onPress={() => moveTo(p)} />)}
    </View>
  );
  const list = searching && (
    <View style={{ gap: 2 }}>
      {down ? <Text style={[s.muted, { padding: 12 }]}>{canType ? SEARCH_DOWN : SEARCH_DOWN_HOME}</Text>
        : !results ? <ActivityIndicator color={colors.accent} style={{ padding: 16 }} />
        : results.length === 0 ? <Text style={[s.muted, { padding: 12 }]}>No places found. Try a nearby landmark or area.</Text>
        : results.map((r) => <Row key={r.placeId} icon="location-outline" title={r.main} sub={r.secondary} onPress={() => choose(r)} />)}
    </View>
  );

  return (
    <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
      <Header title={params.title || TITLES[purpose]} />
      <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14 }}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <TextInput value={q} onChangeText={setQ} placeholder="Search street, area, place" placeholderTextColor={colors.placeholder} autoCorrect={false}
            style={[{ flex: 1, paddingVertical: 12, fontFamily: font.medium, fontSize: 16, color: colors.text }, NO_OUTLINE]} accessibilityLabel="Search street, area, place" />
          {!!q && <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={18} color={colors.muted} /></Pressable>}
        </View>
      </View>

      {mapOn && !searching ? (
        <View style={{ flex: 1 }}>
          <PickerMap center={center} moveKey={moveKey} onCenterChange={onCenterChange} webKey={config.mapsWebKey} onUnavailable={() => setMapOn(false)} />
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="location" size={44} color={colors.green} style={{ marginBottom: 40 }} />
          </View>
          <Pressable onPress={useMine} accessibilityLabel="Go to my location"
            style={{ position: 'absolute', right: 16, bottom: 16, width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line }}>
            <Ionicons name="locate" size={22} color={colors.accent} />
          </Pressable>
        </View>
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
          {searching ? list : quick}
          {down && !mapOn && !canType && quick}
          {down && !mapOn && canType && <Input label="Type the address" value={typed} onChangeText={setTyped} placeholder="House number, street, area, town" multiline />}
        </ScrollView>
      )}

      {mapOn && !searching && !q && saved.length + recentPlaces.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingTop: 10 }}>
          {saved.map((a) => <Pill key={a.id} label={a.label} onPress={() => useSaved(a)} />)}
          {recentPlaces.map((p, i) => <Pill key={`r${i}`} label={p.label} onPress={() => moveTo(p)} />)}
        </ScrollView>
      )}

      <View style={{ padding: 16, gap: 10 }}>
        {(mapOn || chosen) && !searching && (
          <View style={[s.row, { gap: 10, alignItems: 'flex-start' }]}>
            <Ionicons name="location-outline" size={20} color={colors.green3} />
            <View style={{ flex: 1 }}>
              {looking ? <Text style={s.muted}>Finding the address…</Text> : chosen ? (
                <>
                  <Text style={s.h3} numberOfLines={1}>{chosen.label}</Text>
                  <Text style={s.muted} numberOfLines={2}>{chosen.address || 'Unnamed place. Add directions at checkout.'}</Text>
                </>
              ) : <Text style={s.muted}>Move the map to put the pin on the place.</Text>}
            </View>
          </View>
        )}
        <Button title="Confirm location" icon="checkmark" onPress={confirm} disabled={looking || !(chosen || (canType && down && !mapOn && typed.trim().length >= 5))} />
      </View>
    </SafeAreaView>
  );
}

function Row({ icon, title, sub, onPress }: { icon: any; title: string; sub?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 12, paddingHorizontal: 4, borderRadius: 12 }, pressed && { backgroundColor: colors.tint2 }]}>
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={icon} size={18} color={colors.accent} /></View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: font.semibold, fontSize: 15, color: colors.text }} numberOfLines={1}>{title}</Text>
        {!!sub && <Text style={s.muted} numberOfLines={1}>{sub}</Text>}
      </View>
    </Pressable>
  );
}

function Pill({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.tint }}>
      <Text style={{ fontFamily: font.semibold, fontSize: 13, color: colors.accent }}>{label}</Text>
    </Pressable>
  );
}
