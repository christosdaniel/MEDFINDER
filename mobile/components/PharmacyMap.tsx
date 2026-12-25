// Native map (iOS/Android) showing pharmacy pins and the patient's location.
import { Linking, Platform, Pressable, View } from 'react-native';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import MapView, { Marker } from 'react-native-maps';
import { Text } from './Text';
import { openDirections } from '../lib/directions';
import { colors, font } from '../lib/theme';

// Google's map on Android needs an API key in the build; without one, opening the map crashes.
const nativeMap = Platform.OS !== 'android' || !!(Constants.expoConfig?.extra as any)?.androidMaps;

export type Pin = { id: number; lat: number; lng: number; title: string; subtitle?: string };

export default function PharmacyMap({ pins, me, height = 220, onPressPin }: {
  pins: Pin[]; me?: { lat: number; lng: number } | null; height?: number; onPressPin?: (id: number) => void;
}) {
  if (!nativeMap) return <OpenInMaps pins={pins} height={height} />;
  const center = pins[0] || me || { lat: 5.56, lng: -0.2 };
  const pts = [...pins, ...(me ? [me] : [])];
  const latD = pts.length > 1 ? Math.max(...pts.map((p) => p.lat)) - Math.min(...pts.map((p) => p.lat)) : 0;
  const lngD = pts.length > 1 ? Math.max(...pts.map((p) => p.lng)) - Math.min(...pts.map((p) => p.lng)) : 0;
  return (
    <MapView
      style={{ height, borderRadius: 14 }}
      showsUserLocation={!!me}
      initialRegion={{
        latitude: pts.length > 1 ? (Math.max(...pts.map((p) => p.lat)) + Math.min(...pts.map((p) => p.lat))) / 2 : center.lat,
        longitude: pts.length > 1 ? (Math.max(...pts.map((p) => p.lng)) + Math.min(...pts.map((p) => p.lng))) / 2 : center.lng,
        latitudeDelta: Math.max(0.02, latD * 1.5),
        longitudeDelta: Math.max(0.02, lngD * 1.5),
      }}
    >
      {pins.map((p) => (
        <Marker key={p.id} coordinate={{ latitude: p.lat, longitude: p.lng }} title={p.title} description={p.subtitle}
          pinColor={colors.green} onCalloutPress={() => onPressPin?.(p.id)} />
      ))}
    </MapView>
  );
}

/** Stand-in for the map on Android builds without a Maps key: opens the Google Maps app. */
function OpenInMaps({ pins, height }: { pins: Pin[]; height: number }) {
  const one = pins.length === 1 ? pins[0] : null;
  const open = () => (one ? openDirections(one.lat, one.lng, one.title) : Linking.openURL('https://www.google.com/maps/search/?api=1&query=pharmacy'));
  return (
    <Pressable onPress={open} accessibilityRole="button" style={{ height: Math.min(height, 160), borderRadius: 20, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="map-outline" size={26} color={colors.accent} />
      </View>
      <Text style={{ fontFamily: font.bold, color: colors.accent }}>{one ? `Open ${one.title} in Google Maps` : 'Open pharmacies in Google Maps'}</Text>
    </Pressable>
  );
}
