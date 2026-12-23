import { useState } from 'react';
import { Image, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { imageUrl } from '../lib/api';
import { colors } from '../lib/theme';

type MCIcon = keyof typeof MaterialCommunityIcons.glyphMap;

/** A drawing of the pack type, used until a medicine has a photo. */
export function formIcon(form?: string | null, name = ''): MCIcon {
  const f = `${form || ''} ${name}`.toLowerCase();
  if (/syrup|suspension|liquid|mixture/.test(f)) return 'bottle-tonic-plus-outline';
  if (/inhaler/.test(f)) return 'lungs';
  if (/injection|vial/.test(f)) return 'needle';
  if (/cream|ointment|gel/.test(f)) return 'lotion-outline';
  if (/drop/.test(f)) return 'eyedropper';
  if (/sachet|powder|ors/.test(f)) return 'package-variant-closed';
  if (/capsule/.test(f)) return 'pill';
  return 'pill-multiple';
}

/** Medicine photo if the pharmacy (or MedFinder) added one, otherwise a drawing of its pack type. */
export default function MedicineIcon({ name, size = 46, imageId, form, radius }: { name: string; size?: number; imageId?: number | null; form?: string | null; radius?: number }) {
  const [failed, setFailed] = useState(false);
  const uri = imageUrl(imageId);
  const box = { width: size, height: size, borderRadius: radius ?? size * 0.26 };
  if (uri && !failed) {
    return <Image source={{ uri }} onError={() => setFailed(true)} style={[box, { backgroundColor: colors.tint2 }]} resizeMode="cover" accessibilityLabel={name} />;
  }
  return (
    <View style={[box, { backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }]} accessibilityLabel={name}>
      <MaterialCommunityIcons name={formIcon(form, name)} size={size * 0.46} color={colors.green3} />
    </View>
  );
}
