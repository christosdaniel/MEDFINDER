// Android: offers the newest APK when there is one, and blocks versions older than the admin's
// "Minimum app version". The download opens in the browser; installing it keeps the sign-in and data.
import { useEffect, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { Button, s } from './ui';
import { useSession } from '../lib/session';
import { getItem, setItem } from '../lib/storage';
import { updateState } from '../lib/app-update';
import { colors, font } from '../lib/theme';

const LATER_KEY = 'mf_update_later';
const FALLBACK_URL = 'https://github.com/christosdaniel/MEDFINDER/releases/tag/android-latest';

export default function UpdatePrompt() {
  const { config } = useSession();
  const insets = useSafeAreaInsets();
  const [laterFor, setLaterFor] = useState<number | null | undefined>(undefined);
  useEffect(() => { getItem(LATER_KEY).then((v) => setLaterFor(Number(v) || null)).catch(() => setLaterFor(null)); }, []);
  if (Platform.OS !== 'android' || laterFor === undefined) return null;

  const build = Number((Constants.expoConfig?.extra as { build?: number } | undefined)?.build) || 0;
  const state = updateState({
    build, version: Constants.expoConfig?.version ?? '0', latestBuild: config.android?.latestBuild ?? null,
    minVersion: config.minAppVersion, laterFor,
  });
  if (state === 'none') return null;
  const download = () => Linking.openURL(config.android?.downloadUrl || FALLBACK_URL);

  if (state === 'required') {
    return (
      <View style={{ position: 'absolute', inset: 0, backgroundColor: colors.bg, padding: 28, paddingTop: insets.top + 60, gap: 16, zIndex: 100 }} accessibilityViewIsModal>
        <Ionicons name="cloud-download-outline" size={48} color={colors.accent} />
        <Text style={s.h1}>Update MedFinder to continue</Text>
        <Text style={s.body}>This version is no longer supported. Download the latest version and open the file to install it. Your account and orders stay as they are.</Text>
        <Button title="Download the update" icon="download-outline" onPress={download} />
      </View>
    );
  }
  const later = () => { const b = config.android?.latestBuild ?? null; setLaterFor(b); setItem(LATER_KEY, String(b)).catch(() => {}); };
  return (
    <View style={{ position: 'absolute', left: 12, right: 12, bottom: insets.bottom + 84, zIndex: 100 }} pointerEvents="box-none">
      <View style={[s.card, { gap: 10, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 }]} accessibilityRole="alert">
        <Text style={[s.body, { fontFamily: font.bold }]}>A new version of MedFinder is available</Text>
        <Text style={s.hint}>Download it and open the file to install. Your account and orders stay as they are.</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button small title="Download" icon="download-outline" onPress={download} style={{ flex: 1 }} />
          <Button small title="Later" variant="secondary" onPress={later} style={{ flex: 1 }} />
        </View>
      </View>
    </View>
  );
}
