// iPhone and iPad in Safari: notifications and full-screen use need the app on the Home Screen first.
// Shown on the home screen until "Not now" (then hidden for 30 days); never once it's installed.
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { s } from './ui';
import { getItem, setItem } from '../lib/storage';
import { isIos, isStandalone } from '../lib/web-base';
import { colors, font } from '../lib/theme';

const KEY = 'mf_a2hs_off';
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

export default function HomeScreenPrompt() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || !isIos() || isStandalone()) return;
    getItem(KEY).then((v) => setShow(!(Number(v) && Date.now() - Number(v) < THIRTY_DAYS))).catch(() => {});
  }, []);
  if (!show) return null;
  const notNow = () => { setShow(false); setItem(KEY, String(Date.now())).catch(() => {}); };
  return (
    <View style={[s.card, { marginHorizontal: 18, flexDirection: 'row', gap: 12, alignItems: 'center' }]} accessibilityRole="summary">
      <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="share-outline" size={22} color={colors.accent} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[s.body, { fontFamily: font.bold }]}>Add MedFinder to your Home Screen</Text>
        <Text style={s.hint}>Tap Share, then “Add to Home Screen”.</Text>
      </View>
      <Pressable onPress={notNow} accessibilityRole="button" hitSlop={10}>
        <Text style={{ color: colors.accent, fontFamily: font.bold }}>Not now</Text>
      </Pressable>
    </View>
  );
}
