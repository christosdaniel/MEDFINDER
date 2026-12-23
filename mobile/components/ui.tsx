import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type TextInputProps, type ViewStyle, type StyleProp } from 'react-native';
import { Text, TextInput } from './Text';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { colors, radius, font, themed } from '../lib/theme';

type IconName = keyof typeof Ionicons.glyphMap;

export function Button({ title, onPress, variant = 'primary', icon, loading, disabled, style, small }: {
  title: string; onPress?: () => void; variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; icon?: IconName;
  loading?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; small?: boolean;
}) {
  const v = btn()[variant];
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [s.btn, small && s.btnSmall, v.box, (disabled || loading) && { opacity: 0.55 }, pressed && { opacity: 0.85 }, style]}
    >
      {loading ? <ActivityIndicator color={v.text.color} /> : icon && <Ionicons name={icon} size={small ? 16 : 18} color={v.text.color} />}
      <Text style={[s.btnText, small && { fontSize: 13 }, v.text]}>{title}</Text>
    </Pressable>
  );
}
const btn = () => ({
  primary: { box: { backgroundColor: colors.green }, text: { color: '#fff' } },
  secondary: { box: { backgroundColor: colors.tint }, text: { color: colors.accent } },
  ghost: { box: { backgroundColor: 'transparent' }, text: { color: colors.green3 } },
  danger: { box: { backgroundColor: colors.redBg }, text: { color: colors.red } },
});

export function Input({ label, error, hint, icon, secureTextEntry, ...props }: TextInputProps & { label?: string; error?: string; hint?: string; icon?: IconName }) {
  // Password fields get an eye button to show/hide what was typed.
  const [visible, setVisible] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      {label && <Text style={s.label}>{label}</Text>}
      <View style={[s.inputWrap, !!error && { borderColor: colors.red }]}>
        {icon && <Ionicons name={icon} size={18} color={colors.muted} />}
        <TextInput placeholderTextColor={colors.placeholder} style={s.input} secureTextEntry={secureTextEntry && !visible} autoCapitalize={secureTextEntry ? 'none' : props.autoCapitalize} autoCorrect={secureTextEntry ? false : props.autoCorrect} {...props} />
        {secureTextEntry && (
          <Pressable onPress={() => setVisible((v) => !v)} hitSlop={10} accessibilityRole="button" accessibilityLabel={visible ? 'Hide password' : 'Show password'}>
            <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
          </Pressable>
        )}
      </View>
      {error ? <Text style={[s.hint, { color: colors.red }]}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  if (onPress) {
    return <Pressable onPress={onPress} style={({ pressed }) => [s.card, style, pressed && { opacity: 0.9 }]}>{children}</Pressable>;
  }
  return <View style={[s.card, style]}>{children}</View>;
}

const TONES = (): Record<string, [string, string]> => ({
  green: [colors.tint, colors.green3], amber: [colors.amber, colors.amberText], red: [colors.redBg, colors.red],
  blue: [colors.blueBg, colors.blue], grey: [colors.grey, colors.muted],
});
const AUTO: Record<string, string> = {
  Available: 'green', 'Low stock': 'amber', 'Out of stock': 'red', pending: 'amber', accepted: 'blue', preparing: 'amber',
  ready: 'green', out_for_delivery: 'blue', completed: 'green', cancelled: 'red', rejected: 'red',
};
export function Badge({ label, tone }: { label: string; tone?: string }) {
  const [bg, fg] = TONES()[tone || AUTO[label] || 'grey'];
  return <View style={[s.badge, { backgroundColor: bg }]}><Text style={[s.badgeText, { color: fg }]}>{label}</Text></View>;
}

export function Header({ title, subtitle, back = true, right }: { title: string; subtitle?: string; back?: boolean; right?: ReactNode }) {
  const router = useRouter();
  return (
    <View style={s.header}>
      {back && (
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={s.iconBtn} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={22} color={colors.accent} />
        </Pressable>
      )}
      <View style={{ flex: 1 }}>
        <Text style={s.headerTitle} numberOfLines={1}>{title}</Text>
        {subtitle && <Text style={s.muted} numberOfLines={1}>{subtitle}</Text>}
      </View>
      {right}
    </View>
  );
}

export function Empty({ icon = 'medkit-outline', title, text, action }: { icon?: IconName; title: string; text?: string; action?: ReactNode }) {
  return (
    <View style={s.empty}>
      <View style={s.emptyIcon}><Ionicons name={icon} size={28} color={colors.green3} /></View>
      <Text style={s.h3}>{title}</Text>
      {text && <Text style={[s.muted, { textAlign: 'center', maxWidth: 280 }]}>{text}</Text>}
      {action}
    </View>
  );
}

export const Loading = () => <View style={{ padding: 40 }}><ActivityIndicator color={colors.accent} /></View>;
export const ErrorBox = ({ text }: { text: string }) => <View style={s.errorBox}><Ionicons name="alert-circle" size={18} color={colors.red} /><Text style={{ color: colors.red, flex: 1 }}>{text}</Text></View>;

export function Section({ title, action, onAction, children }: { title: string; action?: string; onAction?: () => void; children: ReactNode }) {
  return (
    <View style={{ gap: 12 }}>
      <View style={s.rowBetween}>
        <Text style={s.h2}>{title}</Text>
        {action && <Pressable onPress={onAction} style={{ backgroundColor: colors.tint2, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }}><Text style={{ color: colors.accent, fontFamily: font.bold, fontSize: 13 }}>{action}</Text></Pressable>}
      </View>
      {children}
    </View>
  );
}

export function Avatar({ letter, size = 44, color = colors.green }: { letter: string; size?: number; color?: string }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color, fontFamily: font.bold, fontSize: size * 0.4 }}>{letter.toUpperCase()}</Text>
    </View>
  );
}

export function Chip({ label, active, onPress, icon }: { label: string; active?: boolean; onPress?: () => void; icon?: IconName }) {
  return (
    <Pressable onPress={onPress} style={[s.chip, active && { backgroundColor: colors.green, borderColor: colors.green }]}>
      {icon && <Ionicons name={icon} size={14} color={active ? '#fff' : colors.muted} />}
      <Text style={{ color: active ? '#fff' : colors.text, fontFamily: font.bold, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

export const s = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  pad: { padding: 18, gap: 18 },
  h1: { fontSize: 30, lineHeight: 34, fontFamily: font.heavy, color: colors.text, letterSpacing: -0.6 },
  h2: { fontSize: 22, lineHeight: 27, fontFamily: font.heavy, color: colors.text, letterSpacing: -0.3 },
  h3: { fontSize: 16, lineHeight: 21, fontFamily: font.bold, color: colors.text },
  body: { fontSize: 15, color: colors.text, lineHeight: 22, fontFamily: font.regular },
  muted: { fontSize: 13, lineHeight: 18, color: colors.muted, fontFamily: font.medium },
  label: { fontSize: 13, fontFamily: font.semibold, color: colors.text },
  hint: { fontSize: 12, color: colors.muted, fontFamily: font.regular },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: radius.pill, paddingVertical: 15, paddingHorizontal: 22 },
  btnSmall: { paddingVertical: 9, paddingHorizontal: 14 },
  btnText: { fontSize: 16, fontFamily: font.bold },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderColor: 'transparent', borderRadius: radius.m, backgroundColor: colors.tint2, paddingHorizontal: 16 },
  input: { flex: 1, paddingVertical: 15, fontSize: 16, color: colors.text, fontFamily: font.medium, outlineStyle: 'none' } as any,
  card: { backgroundColor: colors.surface, borderRadius: radius.l - 4, padding: 16, borderWidth: 1, borderColor: colors.line },
  badge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  badgeText: { fontSize: 12, fontFamily: font.bold },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: colors.surface },
  headerTitle: { fontSize: 18, fontFamily: font.heavy, color: colors.text, letterSpacing: -0.2 },
  iconBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tint2 },
  empty: { alignItems: 'center', padding: 32, gap: 8 },
  emptyIcon: { width: 60, height: 60, borderRadius: 18, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  errorBox: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.redBg, padding: 12, borderRadius: radius.s },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, backgroundColor: colors.tint2 },
  divider: { height: 1, backgroundColor: colors.line },
}));
