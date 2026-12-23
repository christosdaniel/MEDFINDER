import { Image, View } from 'react-native';
import { Text } from '../../components/Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Button, s } from '../../components/ui';
import { colors, font } from '../../lib/theme';

// Pack shapes scattered over the green stage: [icon, left %, top, size, tilt, tile colour]
const PACKS: [keyof typeof MaterialCommunityIcons.glyphMap, string, number, number, string, string][] = [
  ['pill-multiple', '8%', 40, 86, '-10deg', colors.tint],
  ['bottle-tonic-plus-outline', '58%', 18, 96, '8deg', colors.sunBg],
  ['pill', '36%', 150, 78, '14deg', '#e8f1fb'],
  ['lungs', '70%', 170, 70, '-12deg', colors.tint],
  ['package-variant-closed', '4%', 210, 72, '6deg', '#fdece7'],
];

export default function Welcome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.screen, { backgroundColor: colors.green }]}>
      <View style={{ flex: 1, paddingTop: insets.top + 16 }}>
        <View style={{ alignSelf: 'center', backgroundColor: colors.surface, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 8 }}>
          <Image source={require('../../assets/logo.png')} style={{ width: 170, height: 46 }} resizeMode="contain" accessibilityLabel="MedFinder" />
        </View>
        <View style={{ flex: 1, marginTop: 10 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {PACKS.map(([icon, left, top, size, rot, bg], i) => (
            <View key={i} style={{ position: 'absolute', left: left as any, top, width: size, height: size, borderRadius: size * 0.3, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: rot }] }}>
              <MaterialCommunityIcons name={icon} size={size * 0.5} color={colors.accent} />
            </View>
          ))}
        </View>
      </View>

      <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 32, borderTopRightRadius: 32, padding: 24, paddingBottom: insets.bottom + 24, gap: 14 }}>
        <Text style={{ fontFamily: font.heavy, fontSize: 34, lineHeight: 38, letterSpacing: -1, color: colors.text }}>Your medicine,{'\n'}from the pharmacy nearest you.</Text>
        <Text style={[s.body, { color: colors.muted }]}>See who has it in stock, compare prices, then pick it up or get it delivered.</Text>
        <View style={{ gap: 10, marginTop: 8 }}>
          <Button title="Create an account" onPress={() => router.push('/(auth)/register')} />
          <Button title="I already have an account" variant="secondary" onPress={() => router.push('/(auth)/login')} />
        </View>
      </View>
    </View>
  );
}
