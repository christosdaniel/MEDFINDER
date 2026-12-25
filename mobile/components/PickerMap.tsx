// Map under the picker's fixed centre pin (phones). Google on Android, Apple's map on iPhone.
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import MapView, { PROVIDER_GOOGLE } from 'react-native-maps';

// Google's map on Android needs an API key in the build; without one, opening the map crashes.
const nativeMap = Platform.OS !== 'android' || !!(Constants.expoConfig?.extra as any)?.androidMaps;

/** Whether this build can show a map at all (web: only with a key from the server). */
export const hasMap = (_webKey: string | null) => nativeMap;

export type PickerMapProps = {
  center: { lat: number; lng: number };
  /** Bump to move the map to `center` (after a search or "my location"). */
  moveKey: number;
  onCenterChange: (lat: number, lng: number) => void;
  webKey: string | null;
  onUnavailable?: () => void;
};

export default function PickerMap({ center, moveKey, onCenterChange }: PickerMapProps) {
  const ref = useRef<MapView>(null);
  useEffect(() => {
    if (moveKey) ref.current?.animateToRegion({ latitude: center.lat, longitude: center.lng, latitudeDelta: 0.005, longitudeDelta: 0.005 }, 400);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveKey]);
  if (!nativeMap) return null;
  return (
    <MapView
      ref={ref}
      style={{ flex: 1 }}
      provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
      initialRegion={{ latitude: center.lat, longitude: center.lng, latitudeDelta: 0.005, longitudeDelta: 0.005 }}
      onRegionChangeComplete={(r) => onCenterChange(r.latitude, r.longitude)}
      showsUserLocation
      showsMyLocationButton={false}
      toolbarEnabled={false}
    />
  );
}
