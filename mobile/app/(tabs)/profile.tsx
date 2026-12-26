import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, ScrollView, View } from 'react-native';
import { Text } from '../../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { getCard } from '../../lib/insurance';
import { getItem, setItem } from '../../lib/storage';
import { Card, s } from '../../components/ui';
import { ProfilePic, pickPhoto } from '../../components/Photo';
import { api } from '../../lib/api';
import { show } from '../../lib/dialog';
import { useSession } from '../../lib/session';
import { colors, font } from '../../lib/theme';

export default function Profile() {
  const router = useRouter();
  const { patient, setPatient, signOut, supportPhone, features } = useSession();
  const [uploading, setUploading] = useState(false);
  // Suggest adding an insurance card until there is one or the patient says not now.
  const [askCard, setAskCard] = useState(false);
  useFocusEffect(useCallback(() => {
    let live = true;
    Promise.all([getCard(), getItem(NOTICE_OFF)]).then(([c, off]) => live && setAskCard(!c && off !== '1')).catch(() => {});
    return () => { live = false; };
  }, []));
  if (!patient) return null;

  const upload = async (source: 'library' | 'camera') => {
    const asset = await pickPhoto(source);
    if (!asset) return;
    setUploading(true);
    try { const r = await api.upload('/patient/me/avatar', asset); setPatient(r.patient); }
    catch (e: any) { show('Could not upload photo', e.message); } finally { setUploading(false); }
  };
  const removePhoto = async () => { try { const r = await api.del('/patient/me/avatar'); setPatient(r.patient); } catch (e: any) { show('Could not remove photo', e.message); } };
  const changePhoto = () => {
    if (Platform.OS === 'web') { upload('library'); return; }
    Alert.alert('Profile picture', undefined, [
      { text: 'Take a photo', onPress: () => upload('camera') },
      { text: 'Choose from photos', onPress: () => upload('library') },
      ...(patient.avatarImageId ? [{ text: 'Remove photo', style: 'destructive' as const, onPress: removePhoto }] : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const confirmSignOut = () => {
    if (Platform.OS === 'web') { signOut(); return; }
    Alert.alert('Sign out?', 'You will need your phone number or email and your password to sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);
  };

  const items: [keyof typeof Ionicons.glyphMap, string, () => void][] = [
    ['person-outline', 'Edit profile', () => router.push('/edit-profile')],
    ['location-outline', 'Saved addresses', () => router.push('/addresses')],
    ...(features.health_assistant ? [['medkit-outline', 'Health assistant (AI)', () => router.push('/assistant')] as [keyof typeof Ionicons.glyphMap, string, () => void]] : []),
    ['color-palette-outline', 'Appearance & preferences', () => router.push('/settings')],
    ['shield-checkmark-outline', 'Security & two-step login', () => router.push('/security')],
    ['lock-closed-outline', 'Privacy & my data', () => router.push('/privacy')],
    ['bag-handle-outline', 'My orders', () => router.push('/(tabs)/orders')],
    ['document-text-outline', 'My prescriptions', () => router.push('/prescriptions')],
    ['shield-checkmark-outline', 'Health insurance', () => router.push('/insurance')],
    ['notifications-outline', 'Notifications & restock alerts', () => router.push('/notifications')],
    ['flag-outline', 'Report a problem with a pharmacy', () => router.push('/report')],
    ['call-outline', 'Contact MedFinder support', () => supportPhone && Linking.openURL(`tel:${supportPhone.replace(/\s/g, '')}`)],
  ];

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad}>
        <Text style={s.h1}>Profile</Text>
        <Card style={[s.row, { gap: 14 }]}>
          <Pressable onPress={changePhoto} accessibilityLabel="Change profile picture">
            <ProfilePic imageId={patient.avatarImageId} label={patient.firstName} size={66} />
            <View style={{ position: 'absolute', right: -2, bottom: -2, width: 26, height: 26, borderRadius: 13, backgroundColor: colors.green, borderWidth: 2, borderColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}>
              {uploading ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="camera" size={13} color="#fff" />}
            </View>
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={s.h2}>{patient.firstName} {patient.lastName}</Text>
            <Text style={s.muted}>{patient.phone}</Text>
            {patient.email && <Text style={s.muted}>{patient.email}</Text>}
            <Pressable onPress={changePhoto}><Text style={{ color: colors.green3, fontFamily: font.semibold, marginTop: 4 }}>{patient.avatarImageId ? 'Change photo' : 'Add a profile photo'}</Text></Pressable>
          </View>
        </Card>
        {patient.emailMissing && (
          <Notice icon="mail-outline" text="Add your email address so we can send you sign-in and password reset codes." action="Add email" onPress={() => router.push('/edit-profile')} />
        )}
        {!patient.emailMissing && patient.emailVerified === false && (
          <Notice icon="mail-unread-outline" text={`Confirm ${patient.email} to use it for codes and password resets.`} action="Send code" onPress={async () => {
            try { const r = await api.post('/patient/auth/resend-code', { email: patient.email, purpose: 'verify' }); router.push({ pathname: '/(auth)/verify', params: { email: patient.email!, devOtp: r.devOtp ?? '' } }); }
            catch (e: any) { show('Could not send code', e.message); }
          }} />
        )}
        {askCard && (
          <Notice icon="shield-checkmark-outline" text="Add your insurance card to get insured prices at pharmacies that offer them." action="Add card" onPress={() => router.push('/insurance')}
            onDismiss={() => { setAskCard(false); setItem(NOTICE_OFF, '1').catch(() => {}); }} />
        )}
        {patient.consentNeeded && (
          <Notice icon="document-text-outline" text="We've updated our Privacy Policy and Terms. Please review them." action="Review and accept" onPress={() => router.push('/privacy')} />
        )}
        {patient.passwordWeak && (
          <Notice icon="key-outline" text="Your password is easy to guess. Choose a stronger one to keep your account safe." action="Change password" onPress={() => router.push('/security')} />
        )}
        <Card style={{ paddingVertical: 4 }}>
          {items.map(([icon, label, onPress], i) => (
            <Pressable key={label} onPress={onPress} style={[s.row, { paddingVertical: 15 }, i > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}>
              <Ionicons name={icon} size={20} color={colors.green3} />
              <Text style={[s.body, { flex: 1 }]}>{label}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          ))}
        </Card>
        <Pressable onPress={confirmSignOut} style={[s.card, s.row, { justifyContent: 'center' }]}>
          <Ionicons name="log-out-outline" size={20} color={colors.red} />
          <Text style={{ color: colors.red, fontFamily: font.bold }}>Sign out</Text>
        </Pressable>
        <Text style={[s.muted, { textAlign: 'center', fontSize: 12 }]}>MedFinder Ghana · v1.0.0{'\n'}Find medicine, save time and stay healthy.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const NOTICE_OFF = 'mf_ins_notice_off';

function Notice({ icon, text, action, onPress, onDismiss }: { icon: keyof typeof Ionicons.glyphMap; text: string; action: string; onPress: () => void; onDismiss?: () => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, backgroundColor: colors.sunBg, borderRadius: 16, padding: 14, alignItems: 'flex-start' }}>
      <Ionicons name={icon} size={20} color={colors.amberText} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ color: colors.amberText, fontSize: 14, lineHeight: 19 }}>{text}</Text>
        <View style={{ flexDirection: 'row', gap: 18 }}>
          <Pressable onPress={onPress} accessibilityRole="button"><Text style={{ color: colors.amberText, fontFamily: font.bold }}>{action}</Text></Pressable>
          {onDismiss && <Pressable onPress={onDismiss} accessibilityRole="button"><Text style={{ color: colors.amberText }}>Not now</Text></Pressable>}
        </View>
      </View>
    </View>
  );
}
