import { Stack } from 'expo-router';
import { Platform, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '../lib/session';
import { PrefsProvider, usePrefs } from '../lib/prefs';
import { colors } from '../lib/theme';
import { useFonts, Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold, Figtree_700Bold, Figtree_800ExtraBold } from '@expo-google-fonts/figtree';

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold, Figtree_700Bold, Figtree_800ExtraBold });
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: '#0b4a2e' }} />;
  return (
    <SafeAreaProvider>
      <PrefsProvider>
        <SessionProvider>
          <Shell />
        </SessionProvider>
      </PrefsProvider>
    </SafeAreaProvider>
  );
}

/** Re-renders on every theme or text-size change, so the screens below redraw with the new palette. */
function Shell() {
  const { dark, loaded, prefs } = usePrefs();
  if (!loaded) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      {/* On laptops/PCs (web) keep the app at a comfortable reading width. */}
      <View style={{ flex: 1, backgroundColor: Platform.OS === 'web' ? colors.frame : colors.bg }}>
        <View style={{ flex: 1, width: '100%', maxWidth: Platform.OS === 'web' ? 760 : undefined, alignSelf: 'center', backgroundColor: colors.bg }}>
          <Stack key={`${dark}-${prefs.textSize}`} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
        </View>
      </View>
    </>
  );
}
