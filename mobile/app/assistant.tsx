import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Text, TextInput } from '../components/Text';
import { Header, s } from '../components/ui';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { getItem, setItem } from '../lib/storage';
import { colors, font, km, money } from '../lib/theme';

type Card =
  | { type: 'medicine'; id: number; name: string; strength: string | null; needsPrescription: boolean; fromPrice: number | null; pharmacies: number }
  | { type: 'pharmacy'; id: number; name: string; address: string; distanceKm: number | null; delivers: boolean };
type Msg = { role: 'user' | 'assistant'; content: string; cards?: Card[] };

const STARTERS = [
  'I have a fever and headache. What should I do?',
  'What is amoxicillin used for?',
  'Where can I buy paracetamol near me?',
  'How do I know if it is malaria?',
];
const GREETING = (name: string): Msg => ({
  role: 'assistant',
  content: `Hi ${name}! I'm the MedFinder Health Assistant. Ask me about a medicine, a symptom or an illness, and I can show you pharmacies near you that have what you need in stock.`,
});

/** Chat with the AI health assistant. The conversation is kept on this phone. */
export default function Assistant() {
  const router = useRouter();
  const { patient, coords, config } = useSession();
  const key = `mf_assistant_${patient?.id ?? 'guest'}`;
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    getItem(key).then((raw) => setMsgs(raw ? JSON.parse(raw) : [GREETING(patient?.firstName || 'there')])).catch(() => setMsgs([GREETING(patient?.firstName || 'there')]));
  }, [key, patient?.firstName]);
  useEffect(() => { if (msgs.length) setItem(key, JSON.stringify(msgs.slice(-40))).catch(() => {}); }, [msgs, key]);
  useEffect(() => { setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80); }, [msgs.length, busy]);

  const send = async (content: string) => {
    const q = content.trim();
    if (!q || busy) return;
    const next: Msg[] = [...msgs, { role: 'user', content: q }];
    setMsgs(next); setText(''); setBusy(true); setError('');
    try {
      const r = await api.post<{ reply: string; cards: Card[] }>('/patient/assistant/chat', {
        messages: next.map(({ role, content }) => ({ role, content })),
        ...(coords.source !== 'default' ? { lat: coords.lat, lng: coords.lng } : {}),
      });
      setMsgs([...next, { role: 'assistant', content: r.reply, cards: r.cards }]);
    } catch (e: any) {
      setError(e.message || 'The assistant could not answer. Please try again.');
    } finally { setBusy(false); }
  };
  const newChat = () => { setMsgs([GREETING(patient?.firstName || 'there')]); setError(''); };

  return (
    <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
      <Header title="Health assistant" subtitle="AI help · not a doctor"
        right={msgs.length > 1 ? <Pressable onPress={newChat} hitSlop={8} accessibilityLabel="Start a new chat"><Ionicons name="create-outline" size={22} color={colors.accent} /></Pressable> : undefined} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView ref={scroll} contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', gap: 10, backgroundColor: colors.sunBg, borderRadius: 16, padding: 12 }}>
            <Ionicons name="medkit-outline" size={18} color={colors.amberText} style={{ marginTop: 1 }} />
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: colors.amberText }}>
              For information only. It can't diagnose you or replace a doctor or pharmacist. In an emergency call <Text style={{ fontFamily: font.bold, color: colors.amberText }}>112</Text> or go to the nearest hospital.
            </Text>
          </View>
          {config.aiTestMode && (
            <View style={{ flexDirection: 'row', gap: 10, backgroundColor: colors.tint2, borderRadius: 16, padding: 12 }}>
              <Ionicons name="information-circle-outline" size={18} color={colors.muted} style={{ marginTop: 1 }} />
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: colors.muted }}>
                Test version: the AI provider may use these chats to improve its service. Don't type your name, phone number or other personal details.
              </Text>
            </View>
          )}

          {msgs.map((m, i) => <Bubble key={i} m={m} onCard={(c) => router.push(c.type === 'medicine' ? `/medicine/${c.id}` : `/pharmacy/${c.id}`)} />)}

          {msgs.length <= 1 && !busy && (
            <View style={{ gap: 8, marginTop: 4 }}>
              <Text style={[s.muted, { fontSize: 13 }]}>Try asking</Text>
              {STARTERS.map((q) => (
                <Pressable key={q} onPress={() => send(q)} style={{ alignSelf: 'flex-start', borderRadius: 999, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14, paddingVertical: 9 }}>
                  <Text style={{ fontSize: 14, color: colors.accent, fontFamily: font.semibold }}>{q}</Text>
                </Pressable>
              ))}
            </View>
          )}

          {busy && (
            <View style={[bubble('assistant'), { flexDirection: 'row', gap: 8, alignItems: 'center' }]}>
              <ActivityIndicator size="small" color={colors.green2} />
              <Text style={s.muted}>Checking…</Text>
            </View>
          )}
          {!!error && (
            <Pressable onPress={() => { const last = msgs[msgs.length - 1]; if (last?.role === 'user') { setMsgs(msgs.slice(0, -1)); send(last.content); } }}
              style={{ backgroundColor: colors.redBg, borderRadius: 14, padding: 12 }}>
              <Text style={{ color: colors.red, fontSize: 14 }}>{error} Tap to try again.</Text>
            </Pressable>
          )}
        </ScrollView>

        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.bg }}>
          <TextInput value={text} onChangeText={setText} placeholder="Ask about a medicine or symptom" multiline maxLength={2000}
            style={{ flex: 1, maxHeight: 120, backgroundColor: colors.tint2, borderRadius: 22, paddingHorizontal: 16, paddingTop: 11, paddingBottom: 11, fontSize: 15 }}
            onSubmitEditing={() => send(text)} blurOnSubmit={false} accessibilityLabel="Message" />
          <Pressable onPress={() => send(text)} disabled={!text.trim() || busy} accessibilityLabel="Send"
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: text.trim() && !busy ? colors.green : colors.grey, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="arrow-up" size={22} color={text.trim() && !busy ? '#fff' : colors.muted} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const bubble = (role: Msg['role']) => ({
  alignSelf: role === 'user' ? ('flex-end' as const) : ('flex-start' as const),
  maxWidth: '86%' as const,
  backgroundColor: role === 'user' ? colors.green : colors.tint2,
  borderRadius: 20,
  borderBottomRightRadius: role === 'user' ? 6 : 20,
  borderBottomLeftRadius: role === 'user' ? 20 : 6,
  paddingHorizontal: 14,
  paddingVertical: 10,
});

function Bubble({ m, onCard }: { m: Msg; onCard: (c: Card) => void }) {
  const fg = m.role === 'user' ? '#fff' : colors.text;
  return (
    <View style={{ gap: 8 }}>
      <View style={bubble(m.role)}>
        <RichText text={m.content} color={fg} />
      </View>
      {m.cards?.map((c) => (
        <Pressable key={`${c.type}${c.id}`} onPress={() => onCard(c)} accessibilityRole="button"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, maxWidth: '86%', borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, padding: 12 }}>
          <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}>
            {c.type === 'medicine'
              ? <MaterialCommunityIcons name="pill" size={22} color={colors.accent} />
              : <MaterialCommunityIcons name="storefront-outline" size={22} color={colors.accent} />}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: font.bold, fontSize: 15 }} numberOfLines={1}>{c.name}{c.type === 'medicine' && c.strength ? ` ${c.strength}` : ''}</Text>
            <Text style={[s.muted, { fontSize: 13 }]} numberOfLines={1}>
              {c.type === 'medicine'
                ? c.pharmacies ? `From ${money(c.fromPrice!)} · ${c.pharmacies} ${c.pharmacies === 1 ? 'pharmacy' : 'pharmacies'}${c.needsPrescription ? ' · Prescription' : ''}` : 'Not in stock right now'
                : [c.distanceKm != null ? km(c.distanceKm) : null, c.delivers ? 'Delivers' : 'Pickup', c.address].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      ))}
    </View>
  );
}

/** Light formatting for replies: **bold** and "- " bullets. */
function RichText({ text, color }: { text: string; color: string }) {
  const lines = text.split('\n');
  return (
    <View style={{ gap: 4 }}>
      {lines.map((line, i) => {
        if (!line.trim()) return <View key={i} style={{ height: 4 }} />;
        const bullet = /^\s*([-*•]|\d+\.)\s+/.exec(line);
        const body = bullet ? line.slice(bullet[0].length) : line.replace(/^#+\s*/, '');
        const parts = body.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
        const inner = parts.map((p, j) => p.startsWith('**') && p.endsWith('**')
          ? <Text key={j} style={{ fontFamily: font.bold, color, fontSize: 15, lineHeight: 21 }}>{p.slice(2, -2)}</Text>
          : <Text key={j} style={{ color, fontSize: 15, lineHeight: 21 }}>{p}</Text>);
        return bullet ? (
          <View key={i} style={{ flexDirection: 'row', gap: 8, paddingLeft: 2 }}>
            <Text style={{ color, fontSize: 15, lineHeight: 21 }}>{/\d/.test(bullet[1]) ? bullet[1] : '•'}</Text>
            <Text style={{ flex: 1, color, fontSize: 15, lineHeight: 21 }}>{inner}</Text>
          </View>
        ) : <Text key={i} style={{ color, fontSize: 15, lineHeight: 21 }}>{inner}</Text>;
      })}
    </View>
  );
}
