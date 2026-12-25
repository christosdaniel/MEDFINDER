import { useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CATEGORIES, CartBar, PharmacyCard } from '../../components/cards';
import { Badge, Chip, Empty, Loading, s } from '../../components/ui';
import MedicineIcon from '../../components/MedicineIcon';
import PrescriptionEntry from '../../components/PrescriptionEntry';
import { api, type MedicineSummary, type PharmacySummary } from '../../lib/api';
import { useSession } from '../../lib/session';
import { colors, isDark, money, font } from '../../lib/theme';

export default function Search() {
  const router = useRouter();
  const { q: loc } = useSession();
  const [mode, setMode] = useState<'medicine' | 'pharmacy'>('medicine');
  const params = useLocalSearchParams<{ q?: string }>();
  const [text, setText] = useState(params.q || '');
  // A category shortcut on Home opens Search with that category filled in.
  useEffect(() => { if (params.q) { setMode('medicine'); setText(params.q); } }, [params.q]);
  const [meds, setMeds] = useState<MedicineSummary[]>([]);
  const [pharms, setPharms] = useState<PharmacySummary[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => { api.get('/patient/recent-searches').then((r) => setRecent(r.searches)).catch(() => {}); }, []);

  // Debounced search as the user types.
  useEffect(() => {
    const term = text.trim();
    if (term.length < 2) { setMeds([]); setPharms([]); return; }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        if (mode === 'medicine') setMeds((await api.get(`/medicines/search?q=${encodeURIComponent(term)}&${loc}`)).results);
        else setPharms((await api.get(`/pharmacies?q=${encodeURIComponent(term)}&${loc}`)).pharmacies);
      } catch { /* ignore */ } finally { setLoading(false); }
    }, 350);
    return () => clearTimeout(t);
  }, [text, mode, loc]);

  const popular = ['Paracetamol', 'Coartem', 'Amoxicillin', 'ORS', 'Vitamin C', 'Ibuprofen'];
  const showSuggestions = text.trim().length < 2;

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <View style={{ padding: 18, paddingBottom: 14, gap: 14, backgroundColor: colors.surface }}>
        <Text style={s.h1}>Search</Text>
        <View style={[s.inputWrap, { backgroundColor: colors.tint2 }]}>
          <Ionicons name="search" size={20} color={colors.muted} />
          <TextInput autoFocus={!params.q} value={text} onChangeText={setText} placeholder={mode === 'medicine' ? 'e.g. Paracetamol, Coartem' : 'Pharmacy name or area'} placeholderTextColor={colors.placeholder} style={s.input} returnKeyType="search" autoCorrect={false} />
          {!!text && <Pressable onPress={() => setText('')}><Ionicons name="close-circle" size={20} color={colors.muted} /></Pressable>}
        </View>
        <View style={s.row}>
          <Chip label="Medicines" icon="medkit-outline" active={mode === 'medicine'} onPress={() => setMode('medicine')} />
          <Chip label="Pharmacies" icon="storefront-outline" active={mode === 'pharmacy'} onPress={() => setMode('pharmacy')} />
        </View>
      </View>

      {showSuggestions ? (
        <ScrollView contentContainerStyle={[s.pad, { paddingTop: 6 }]}>
          <PrescriptionEntry compact />
          {recent.length > 0 && (
            <View style={{ gap: 10 }}>
              <Text style={s.h3}>Recent searches</Text>
              <View style={[s.row, { flexWrap: 'wrap' }]}>{recent.map((r) => <Chip key={r} label={r} icon="time-outline" onPress={() => { setMode('medicine'); setText(r); }} />)}</View>
            </View>
          )}
          <View style={{ gap: 10 }}>
            <Text style={s.h3}>Popular searches</Text>
            <View style={[s.row, { flexWrap: 'wrap' }]}>{popular.map((r) => <Chip key={r} label={r} onPress={() => { setMode('medicine'); setText(r); }} />)}</View>
          </View>
          <View style={{ gap: 12 }}>
            <Text style={s.h2}>Browse by need</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {CATEGORIES.map((c) => (
                <Pressable key={c.label} onPress={() => { setMode('medicine'); setText(c.q); }} style={{ width: '48%', flexGrow: 1, height: 84, borderRadius: 20, backgroundColor: isDark ? colors.tint : c.bg, padding: 14, justifyContent: 'space-between', overflow: 'hidden' }}>
                  <Text style={{ fontFamily: font.bold, fontSize: 15, color: colors.text }}>{c.label}</Text>
                  <MaterialCommunityIcons name={c.icon} size={54} color={colors.accent} style={{ position: 'absolute', right: -4, bottom: -8, opacity: 0.22 }} />
                </Pressable>
              ))}
            </View>
          </View>
        </ScrollView>
      ) : loading && !meds.length && !pharms.length ? <Loading /> : mode === 'medicine' ? (
        <FlatList
          data={meds}
          keyExtractor={(m) => String(m.id)}
          contentContainerStyle={{ padding: 18, paddingBottom: 110, gap: 14 }}
          ListEmptyComponent={<Empty icon="search" title="No medicines found" text="Check the spelling or try the generic name." />}
          renderItem={({ item: m }) => (
            <Pressable onPress={() => router.push(`/medicine/${m.id}`)} style={[s.row, { gap: 14, paddingVertical: 6 }]}>
              <MedicineIcon name={m.name} imageId={m.imageId} form={m.form} size={72} radius={18} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.h3}>{m.name} <Text style={s.muted}>{m.strength}</Text></Text>
                <Text style={s.muted}>{[m.form, m.category].filter(Boolean).join(' · ')}</Text>
                {m.requiresPrescription && <Badge label="Prescription needed" tone="blue" />}
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                {m.pharmacies ? (<><Text style={{ fontFamily: font.heavy, color: colors.accent }}>{money(m.minPrice)}</Text><Text style={[s.muted, { fontSize: 12 }]}>{m.pharmacies} pharmac{m.pharmacies === 1 ? 'y' : 'ies'}</Text></>) : <Badge label="Out of stock" />}
              </View>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={pharms}
          keyExtractor={(p) => String(p.id)}
          contentContainerStyle={{ padding: 18, paddingBottom: 110, gap: 22 }}
          ListEmptyComponent={<Empty icon="storefront-outline" title="No pharmacies found" text="Try the area name, like Osu or Madina." />}
          renderItem={({ item: p }) => <PharmacyCard p={p} />}
        />
      )}
      <CartBar />
    </SafeAreaView>
  );
}
