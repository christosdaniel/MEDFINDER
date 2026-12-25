// "Directions" in the patient's choice of app: Google Maps, Apple Maps (iPhone) or Waze.
import { Alert, Linking, Platform } from 'react-native';

const google = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
const apple = (lat: number, lng: number) => `http://maps.apple.com/?daddr=${lat},${lng}`;
const waze = (lat: number, lng: number) => `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;

export function openDirections(lat: number, lng: number, name: string): void {
  const go = (url: string) => Linking.openURL(url).catch(() => Linking.openURL(google(lat, lng)));
  if (Platform.OS === 'web') { go(google(lat, lng)); return; }
  Alert.alert(`Directions to ${name}`, 'Open in', [
    ...(Platform.OS === 'ios' ? [{ text: 'Apple Maps', onPress: () => go(apple(lat, lng)) }] : []),
    { text: 'Google Maps', onPress: () => go(google(lat, lng)) },
    { text: 'Waze', onPress: () => go(waze(lat, lng)) },
    { text: 'Cancel', style: 'cancel' as const },
  ]);
}
