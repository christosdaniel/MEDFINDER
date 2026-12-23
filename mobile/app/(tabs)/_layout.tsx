import { Redirect, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSession } from '../../lib/session';
import { colors, font } from '../../lib/theme';

export default function TabsLayout() {
  const { patient, ready } = useSession();
  if (ready && !patient) return <Redirect href="/(auth)/welcome" />;
  // Filled icon when the tab is selected, outline otherwise.
  const icon = (name: string) => ({ color, focused }: { color: unknown; focused: boolean }) =>
    <Ionicons name={(focused ? name : `${name}-outline`) as keyof typeof Ionicons.glyphMap} color={color as string} size={24} />;
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: colors.accent,
      tabBarInactiveTintColor: '#8a9a91',
      tabBarStyle: { borderTopWidth: 0, height: 68, paddingTop: 8, paddingBottom: 10, backgroundColor: colors.surface, shadowColor: '#0b4a2e', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: -4 }, elevation: 8 },
      tabBarLabelStyle: { fontSize: 11, lineHeight: 14, fontFamily: font.bold },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home') }} />
      <Tabs.Screen name="search" options={{ title: 'Search', tabBarIcon: icon('search') }} />
      <Tabs.Screen name="pharmacies" options={{ title: 'Pharmacies', tabBarIcon: icon('storefront') }} />
      <Tabs.Screen name="orders" options={{ title: 'Orders', tabBarIcon: icon('receipt') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon('person') }} />
    </Tabs>
  );
}
