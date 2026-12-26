// A price as the patient pays it: discounted prices show the normal price struck through and
// a "Sale" or "Insured price" tag; an insured price the patient can't get yet shows as a hint
// that opens Health insurance.
import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from './Text';
import { colors, font, money } from '../lib/theme';
import type { PriceInfo } from '../lib/api';

export const TAG_TEXT = { sale: 'Sale', insured: 'Insured price' } as const;

export function PriceTag({ tag }: { tag?: 'sale' | 'insured' | null }) {
  if (!tag) return null;
  const sale = tag === 'sale';
  return (
    <View style={{ backgroundColor: sale ? colors.sunBg : colors.tint, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 7 }}>
      <Text style={{ color: sale ? colors.amberText : colors.accent, fontSize: 11, fontFamily: font.bold }}>{TAG_TEXT[tag]}</Text>
    </View>
  );
}

export function Price({ line, size = 16, muted, hint = true }: { line: PriceInfo; size?: number; muted?: boolean; hint?: boolean }) {
  const router = useRouter();
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6, rowGap: 2 }}>
        <Text style={{ fontFamily: font.heavy, fontSize: size, color: muted ? colors.muted : colors.text }}>{money(line.price)}</Text>
        {line.was != null && <Text style={{ fontFamily: font.medium, fontSize: Math.max(12, size - 4), color: colors.muted, textDecorationLine: 'line-through' }}>{money(line.was)}</Text>}
        <PriceTag tag={line.tag} />
      </View>
      {hint && line.insuredPrice != null && (
        <Pressable onPress={() => router.push('/insurance')} hitSlop={4} accessibilityRole="link">
          <Text style={{ fontFamily: font.semibold, fontSize: 12, color: colors.green3 }}>{money(line.insuredPrice)} with verified insurance</Text>
        </Pressable>
      )}
    </View>
  );
}
