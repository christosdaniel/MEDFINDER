// Health insurance: add one card, see whether MedFinder has checked it, replace or remove it.
// A verified card unlocks pharmacies' insured prices. Pharmacies never see the card.
import { useCallback, useState } from 'react';
import { Alert, Image, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { Text } from '../components/Text';
import { Button, Card, Chip, Empty, ErrorBox, Header, Input, Loading, s } from '../components/ui';
import PrivateImage from '../components/PrivateImage';
import type { InsuranceCard, UploadAsset } from '../lib/api';
import { INSURERS, addCard, fmtDay, getCard, removeCard } from '../lib/insurance';
import { pickFile, type RxSource } from '../lib/prescriptions';
import { confirmBox, show } from '../lib/dialog';
import { colors, font } from '../lib/theme';

type Photo = UploadAsset | null;

/** Camera or photo library on phones; the file chooser on the web. */
function choosePhoto(set: (p: Photo) => void) {
  const go = async (src: RxSource) => { const a = await pickFile(src); if (a) set(a); };
  if (Platform.OS === 'web') { go('library'); return; }
  Alert.alert('Card photo', 'Make sure the whole card is in the picture and easy to read.', [
    { text: 'Take a photo', onPress: () => go('camera') },
    { text: 'Choose a photo', onPress: () => go('library') },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

export default function Insurance() {
  const [card, setCard] = useState<InsuranceCard | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => { getCard().then(setCard).catch((e) => { setError(e.message); setCard(null); }); }, []);
  useFocusEffect(load);

  return (
    <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
      <Header title="Health insurance" />
      <ScrollView contentContainerStyle={[s.pad, { gap: 16 }]} keyboardShouldPersistTaps="handled">
        {card === undefined ? <Loading /> : editing ? (
          <CardForm onCancel={() => setEditing(false)} onSaved={(c) => { setCard(c); setEditing(false); }} />
        ) : !card ? (
          <>
            {!!error && <ErrorBox text={error} />}
            <Empty icon="shield-checkmark-outline" title="No insurance card yet"
              text="Add your health insurance card to get insured prices at pharmacies that offer them."
              action={<Button title="Add card" icon="add" onPress={() => setEditing(true)} />} />
            <Text style={[s.muted, { textAlign: 'center' }]}>Pharmacies never see your card. Only you and the MedFinder staff who check it can.</Text>
          </>
        ) : (
          <CardView card={card} onEdit={() => setEditing(true)} onRemoved={() => setCard(null)} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function StatusLine({ card }: { card: InsuranceCard }) {
  const look = {
    pending: { icon: 'time-outline', fg: colors.amberText, bg: colors.sunBg, title: 'Being checked', text: 'We usually check cards within a day.' },
    verified: { icon: 'checkmark-circle', fg: colors.accent, bg: colors.tint, title: `Verified until ${fmtDay(card.expiresOn)}`, text: "You'll see insured prices at pharmacies that offer them." },
    rejected: { icon: 'close-circle', fg: colors.red, bg: colors.redBg, title: 'Not accepted', text: card.reason || '' },
    expired: { icon: 'alert-circle', fg: colors.red, bg: colors.redBg, title: `Expired on ${fmtDay(card.expiresOn)}`, text: 'Add your new card to keep getting insured prices.' },
  }[card.status];
  return (
    <View style={{ flexDirection: 'row', gap: 12, padding: 14, borderRadius: 16, backgroundColor: look.bg }}>
      <Ionicons name={look.icon as any} size={24} color={look.fg} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontFamily: font.bold, fontSize: 16, color: look.fg }}>{look.title}</Text>
        {!!look.text && <Text style={{ color: colors.text }}>{look.text}</Text>}
      </View>
    </View>
  );
}

function CardView({ card, onEdit, onRemoved }: { card: InsuranceCard; onEdit: () => void; onRemoved: () => void }) {
  const [busy, setBusy] = useState(false);
  const remove = () => confirmBox('Remove your card?', 'Its photos are deleted and you stop getting insured prices.', async () => {
    setBusy(true);
    try { await removeCard(); onRemoved(); } catch (e: any) { show('Could not remove card', e.message); } finally { setBusy(false); }
  });
  return (
    <>
      <StatusLine card={card} />
      <Card style={{ gap: 10 }}>
        <Row label="Insurer" value={card.insurer} />
        <Row label="Member number" value={card.memberNumber} />
        <Row label="Expires" value={fmtDay(card.expiresOn)} />
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
          <View style={{ flex: 1, height: 110, borderRadius: 12, overflow: 'hidden' }}><PrivateImage fileId={card.frontFileId} style={{ width: '100%', height: '100%' }} /></View>
          {card.backFileId && <View style={{ flex: 1, height: 110, borderRadius: 12, overflow: 'hidden' }}><PrivateImage fileId={card.backFileId} style={{ width: '100%', height: '100%' }} /></View>}
        </View>
      </Card>
      {card.status === 'rejected' && <Button title="Try again" icon="refresh" onPress={onEdit} />}
      {card.status === 'expired' && <Button title="Update card" icon="refresh" onPress={onEdit} />}
      {(card.status === 'pending' || card.status === 'verified') && <Button title="Replace card" variant="secondary" onPress={onEdit} />}
      <Button title="Remove card" variant="ghost" onPress={remove} loading={busy} />
      <Text style={[s.muted, { textAlign: 'center' }]}>Pharmacies never see your card. They only see that an order used an insured price.</Text>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <View style={s.rowBetween}><Text style={s.muted}>{label}</Text><Text style={[s.body, { fontFamily: font.semibold, flexShrink: 1, textAlign: 'right' }]}>{value}</Text></View>;
}

function PhotoPick({ label, photo, onPick }: { label: string; photo: Photo; onPick: (p: Photo) => void }) {
  return (
    <Pressable onPress={() => choosePhoto(onPick)} accessibilityRole="button"
      style={{ flex: 1, height: 120, borderRadius: 14, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.tint2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', gap: 6 }}>
      {photo ? <Image source={{ uri: photo.uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" /> : (
        <><Ionicons name="camera-outline" size={26} color={colors.accent} /><Text style={{ fontFamily: font.semibold, color: colors.accent, textAlign: 'center', paddingHorizontal: 8 }}>{label}</Text></>
      )}
    </Pressable>
  );
}

function CardForm({ onCancel, onSaved }: { onCancel: () => void; onSaved: (c: InsuranceCard) => void }) {
  const [insurer, setInsurer] = useState('');
  const [other, setOther] = useState('');
  const [member, setMember] = useState('');
  const [expires, setExpires] = useState('');
  const [front, setFront] = useState<Photo>(null);
  const [back, setBack] = useState<Photo>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = !!insurer && (insurer !== 'Other' || other.trim().length >= 2) && member.trim().length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(expires.trim()) && !!front;
  const send = async () => {
    setBusy(true); setError('');
    try { onSaved(await addCard({ insurer, insurerOther: other, memberNumber: member, expiresOn: expires }, front!, back)); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <Text style={s.h3}>Insurer</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {INSURERS.map((n) => <Chip key={n} label={n} active={insurer === n} onPress={() => setInsurer(n)} />)}
      </View>
      {insurer === 'Other' && <Input label="Name of your insurer" value={other} onChangeText={setOther} placeholder="e.g. Star Assurance" />}
      <Input label="Member number" value={member} onChangeText={setMember} placeholder="As printed on the card" autoCapitalize="characters" />
      <Input label="Expiry date" value={expires} onChangeText={setExpires} placeholder="YYYY-MM-DD" hint="As printed on the card, for example 2027-03-31" keyboardType="numbers-and-punctuation" />
      <Text style={s.h3}>Card photos</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <PhotoPick label="Photo of the front" photo={front} onPick={setFront} />
        <PhotoPick label="Photo of the back (optional)" photo={back} onPick={setBack} />
      </View>
      <Text style={s.muted}>We check your card by hand. Only you and the MedFinder staff who check it can see these photos.</Text>
      {!!error && <ErrorBox text={error} />}
      <Button title="Send for checking" onPress={send} loading={busy} disabled={!ready || busy} />
      <Button title="Cancel" variant="ghost" onPress={onCancel} />
    </>
  );
}
