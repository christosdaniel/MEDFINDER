// Web: Google's JavaScript map, with the browser key the server sends in /config.
import { createElement, useEffect, useRef } from 'react';
import { View } from 'react-native';
import type { PickerMapProps } from './PickerMap';

export type { PickerMapProps };
export const hasMap = (webKey: string | null) => !!webKey;

let loading: Promise<any> | null = null;
function loadGoogle(key: string): Promise<any> {
  const w = window as any;
  if (w.google?.maps?.Map) return Promise.resolve(w.google);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      w.__mfMapsReady = () => resolve(w.google);
      const sc = document.createElement('script');
      sc.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&loading=async&callback=__mfMapsReady`;
      sc.async = true;
      sc.onerror = () => { loading = null; reject(new Error('map')); };
      document.head.appendChild(sc);
    });
    // Google calls this when the key is refused.
    w.gm_authFailure = () => w.__mfMapsFailed?.();
  }
  return loading;
}

export default function PickerMap({ center, moveKey, onCenterChange, webKey, onUnavailable }: PickerMapProps) {
  const el = useRef<HTMLDivElement | null>(null);
  const map = useRef<any>(null);
  const cb = useRef(onCenterChange); cb.current = onCenterChange;
  useEffect(() => {
    if (!webKey) return;
    let off = false;
    (window as any).__mfMapsFailed = () => onUnavailable?.();
    loadGoogle(webKey).then((g) => {
      if (off || !el.current) return;
      map.current = new g.maps.Map(el.current, {
        center: { lat: center.lat, lng: center.lng }, zoom: 17, disableDefaultUI: true, zoomControl: true,
        gestureHandling: 'greedy', clickableIcons: false,
      });
      map.current.addListener('idle', () => { const c = map.current.getCenter(); cb.current(c.lat(), c.lng()); });
    }).catch(() => onUnavailable?.());
    return () => { off = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webKey]);
  useEffect(() => { if (moveKey && map.current) map.current.panTo({ lat: center.lat, lng: center.lng }); }, [moveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!webKey) return null;
  return <View style={{ flex: 1 }}>{createElement('div', { ref: el, style: { width: '100%', height: '100%' } })}</View>;
}
