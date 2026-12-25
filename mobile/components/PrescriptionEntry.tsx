// "Order with a prescription" entry, shown on Home and Search.
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Text } from './Text';
import { colors, font } from '../lib/theme';

export default function PrescriptionEntry({ compact }: { compact?: boolean }) {
  const router = useRouter();
  return (
    <Pressable onPress={() => router.push('/prescription/new')} accessibilityRole="button" accessibilityLabel="Order with a prescription"
      style={{ marginHorizontal: compact ? 0 : 18, flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 22, padding: compact ? 12 : 16,
        borderWidth: 1.5, borderColor: colors.line, borderStyle: 'dashed', backgroundColor: colors.surface }}>
      <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: colors.tint2, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="document-text-outline" size={22} color={colors.green} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontFamily: font.bold, fontSize: 15, color: colors.text }}>Order with a prescription</Text>
        <Text style={{ fontSize: 13, color: colors.muted }}>Snap or upload it, and see which pharmacies have everything</Text>
      </View>
      <Ionicons name="camera-outline" size={22} color={colors.accent} />
    </Pressable>
  );
}
