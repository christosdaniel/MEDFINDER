import { useRef, type ComponentRef } from 'react';
import { Pressable, TextInput as RNTextInput, View } from 'react-native';
import { Text, TextInput } from './Text';
import { colors, font } from '../lib/theme';

/** Six boxes for a one-time code; calls onComplete when the sixth digit is typed. */
export function CodeInput({ value, onChange, onComplete, autoFocus = true }: { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; autoFocus?: boolean }) {
  const input = useRef<ComponentRef<typeof RNTextInput>>(null);
  return (
    <View>
      <Pressable onPress={() => input.current?.focus()} style={{ flexDirection: 'row', justifyContent: 'space-between' }} accessibilityLabel="6-digit code">
        {Array.from({ length: 6 }).map((_, i) => (
          <View key={i} style={{ width: 48, height: 58, borderRadius: 12, borderWidth: 1.5, borderColor: value.length === i ? colors.green2 : colors.line, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tint2 }}>
            <Text style={{ fontSize: 24, fontFamily: font.bold, color: colors.text }}>{value[i] || ''}</Text>
          </View>
        ))}
      </Pressable>
      <TextInput
        ref={input}
        value={value}
        onChangeText={(t) => { const c = t.replace(/\D/g, '').slice(0, 6); onChange(c); if (c.length === 6) onComplete?.(c); }}
        keyboardType="number-pad"
        autoFocus={autoFocus}
        maxLength={6}
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        style={{ position: 'absolute', opacity: 0, height: 1, width: 1 }}
      />
    </View>
  );
}

/** Shown only by a local test server (never in production) so codes can be tried without email. */
export function DevCode({ code }: { code?: string }) {
  if (!code) return null;
  return (
    <View style={{ backgroundColor: colors.amber, padding: 10, borderRadius: 10 }}>
      <Text style={{ color: colors.amberText, fontSize: 13 }}>Test server: your code is <Text style={{ fontFamily: font.heavy }}>{code}</Text></Text>
    </View>
  );
}
