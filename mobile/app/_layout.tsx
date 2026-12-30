import { useEffect } from 'react';
import { Stack, router } from 'expo-router';
import { Platform, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { routeForNotification, setUpChannels } from '../lib/push';
import { addInstallTags } from '../lib/web-base';
import UpdatePrompt from '../components/UpdatePrompt';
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
  useNotificationTaps();
  if (!loaded) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      {/* On laptops/PCs (web) keep the app at a comfortable reading width. */}
      <View style={{ flex: 1, backgroundColor: Platform.OS === 'web' ? colors.frame : colors.bg }}>
        <View style={{ flex: 1, width: '100%', maxWidth: Platform.OS === 'web' ? 760 : undefined, alignSelf: 'center', backgroundColor: colors.bg }}>
          <Stack key={`${dark}-${prefs.textSize}`} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
          <UpdatePrompt />
        </View>
      </View>
    </>
  );
}

/** A tapped notification opens its screen: the order, the insurance card or the medicine. */
function useNotificationTaps() {
  useEffect(() => {
    if (Platform.OS === 'web') { addInstallTags(); return; } // browsers open the page from the service worker
    setUpChannels().catch(() => {});
    const open = (r: Notifications.NotificationResponse | null) => {
      if (r) router.push(routeForNotification(r.notification.request.content.data as Record<string, unknown>) as never);
    };
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => {}); // app opened by a tap
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);
}
