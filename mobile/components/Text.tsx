import type { ComponentProps } from 'react';
import { StyleSheet, Text as RNText, TextInput as RNTextInput, type TextProps } from 'react-native';
import { usePrefs } from '../lib/prefs';
import { colors, fontScale } from '../lib/theme';

/** Scale font size and line height by the text size chosen in Settings. */
function scaled(style: TextProps['style']) {
  const flat = StyleSheet.flatten(style) || {};
  const out: any = { color: colors.text, ...flat };
  if (fontScale !== 1) {
    out.fontSize = (flat.fontSize ?? 14) * fontScale;
    if (flat.lineHeight) out.lineHeight = flat.lineHeight * fontScale;
  }
  return out;
}

/** Text that follows the app's theme (colour) and text size. Use instead of react-native's Text. */
export function Text({ style, ...props }: ComponentProps<typeof RNText>) {
  usePrefs(); // re-render when the theme or text size changes
  return <RNText {...props} style={scaled(style)} />;
}

export function TextInput({ style, placeholderTextColor, ...props }: ComponentProps<typeof RNTextInput>) {
  const { dark } = usePrefs();
  return <RNTextInput placeholderTextColor={placeholderTextColor ?? colors.placeholder} keyboardAppearance={dark ? 'dark' : 'light'} {...props} style={scaled(style as TextProps['style'])} />;
}
