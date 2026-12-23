import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/Text';
import { Header, s } from '../components/ui';
import { usePrefs, type Prefs } from '../lib/prefs';
import { colors, font } from '../lib/theme';

type Option<K extends keyof Prefs> = { value: Prefs[K]; label: string; icon?: keyof typeof Ionicons.glyphMap };

/** Appearance (theme, text size) and shopping defaults. Saved on the account. */
export default function Settings() {
  const { prefs, update } = usePrefs();
  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <Header title="Appearance & preferences" />
      <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 40 }]}>
        <Group title="Theme" hint="System follows your phone's light or dark setting.">
          <Choice<'theme'> current={prefs.theme} onPick={(theme) => update({ theme })} options={[
            { value: 'system', label: 'System', icon: 'phone-portrait-outline' },
            { value: 'light', label: 'Light', icon: 'sunny-outline' },
            { value: 'dark', label: 'Dark', icon: 'moon-outline' },
          ]} />
        </Group>

        <Group title="Text size">
          <Choice<'textSize'> current={prefs.textSize} onPick={(textSize) => update({ textSize })} options={[
            { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' }, { value: 'xlarge', label: 'Extra large' },
          ]} />
          <View style={{ backgroundColor: colors.tint2, borderRadius: 16, padding: 14 }}>
            <Text style={s.h3}>Paracetamol 500mg</Text>
            <Text style={s.muted}>Adom Pharmacy, 100 m away</Text>
          </View>
        </Group>

        <Group title="When I look up a medicine, show" hint="You can still switch on the medicine's page.">
          <Choice<'sort'> current={prefs.sort} onPick={(sort) => update({ sort })} options={[
            { value: 'distance', label: 'Nearest first', icon: 'navigate-outline' },
            { value: 'price', label: 'Cheapest first', icon: 'pricetag-outline' },
          ]} />
        </Group>

        <Group title="At checkout, start with">
          <Choice<'method'> current={prefs.method} onPick={(method) => update({ method })} options={[
            { value: 'pickup', label: 'Pickup', icon: 'storefront-outline' },
            { value: 'delivery', label: 'Delivery', icon: 'bicycle-outline' },
          ]} />
        </Group>
      </ScrollView>
    </SafeAreaView>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <Text style={s.h3}>{title}</Text>
        {hint && <Text style={s.hint}>{hint}</Text>}
      </View>
      {children}
    </View>
  );
}

function Choice<K extends keyof Prefs>({ options, current, onPick }: { options: Option<K>[]; current: Prefs[K]; onPick: (v: Prefs[K]) => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.value === current;
        return (
          <Pressable key={o.value} onPress={() => onPick(o.value)} accessibilityRole="radio" accessibilityState={{ checked: on }}
            style={{ flex: 1, alignItems: 'center', gap: 6, paddingVertical: 14, paddingHorizontal: 6, borderRadius: 16, borderWidth: 2, borderColor: on ? colors.green2 : 'transparent', backgroundColor: on ? colors.tint : colors.tint2 }}>
            {o.icon && <Ionicons name={o.icon} size={22} color={on ? colors.accent : colors.muted} />}
            <Text style={{ fontFamily: on ? font.bold : font.semibold, fontSize: 14, color: on ? colors.accent : colors.text, textAlign: 'center' }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
