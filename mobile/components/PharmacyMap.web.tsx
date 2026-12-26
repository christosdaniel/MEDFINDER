// Web map: Google's JavaScript map when the server sends a browser key, otherwise an
// OpenStreetMap embed (also used if Google refuses the key).
import { createElement, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { Pin } from './PharmacyMap';
import { useSession } from '../lib/session';
import { loadGoogleMaps, onMapsAuthFailure } from '../lib/googleMapsWeb';
import { colors } from '../lib/theme';

export type { Pin };

type Props = { pins: Pin[]; me?: { lat: number; lng: number } | null; height?: number; onPressPin?: (id: number) => void };

export default function PharmacyMap(props: Props) {
  const { config } = useSession();
  const [failed, setFailed] = useState(false);
  const key = config.mapsWebKey;
  const box = { height: props.height ?? 220, borderRadius: 14, overflow: 'hidden' as const };
  return <View style={box}>{key && !failed ? <GoogleMap {...props} webKey={key} onFail={() => setFailed(true)} /> : <OsmMap {...props} />}</View>;
}

function GoogleMap({ pins, me, onPressPin, webKey, onFail }: Props & { webKey: string; onFail: () => void }) {
  const el = useRef<HTMLDivElement | null>(null);
  const press = useRef(onPressPin); press.current = onPressPin;
  const sig = JSON.stringify([pins.map((p) => [p.id, p.lat, p.lng]), me ? [me.lat, me.lng] : null]);
  useEffect(() => {
    let off = false;
    const stop = onMapsAuthFailure(onFail);
    loadGoogleMaps(webKey).then((g) => {
      if (off || !el.current) return;
      const map = new g.maps.Map(el.current, { disableDefaultUI: true, zoomControl: true, clickableIcons: false, gestureHandling: 'cooperative' });
      const bounds = new g.maps.LatLngBounds();
      const info = new g.maps.InfoWindow();
      for (const p of pins) {
        const m = new g.maps.Marker({ map, position: { lat: p.lat, lng: p.lng }, title: p.title });
        bounds.extend(m.getPosition());
        m.addListener('click', () => {
          if (pins.length === 1 || !press.current) return;
          const div = document.createElement('div');
          div.style.cssText = 'font: 600 14px sans-serif; color: #111; cursor: pointer';
          div.textContent = p.subtitle ? `${p.title} · ${p.subtitle}` : p.title;
          div.onclick = () => press.current?.(p.id);
          info.setContent(div); info.open({ map, anchor: m });
        });
      }
      if (me) {
        new g.maps.Marker({ map, position: me, title: 'You', icon: { path: g.maps.SymbolPath.CIRCLE, scale: 7, fillColor: colors.accent, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } });
        if (pins.length > 1) bounds.extend(me);
      }
      if (pins.length > 1) map.fitBounds(bounds, 40);
      else { map.setCenter(pins[0] || me || { lat: 5.56, lng: -0.2 }); map.setZoom(15); }
    }).catch(onFail);
    return () => { off = true; stop(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webKey, sig]);
  return createElement('div', { ref: el, style: { width: '100%', height: '100%' }, 'aria-label': 'Map' });
}

function OsmMap({ pins, me }: Props) {
  const c = pins[0] || me || { lat: 5.56, lng: -0.2 };
  const d = pins.length > 1 ? 0.06 : 0.008;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${c.lng - d},${c.lat - d},${c.lng + d},${c.lat + d}&layer=mapnik&marker=${c.lat},${c.lng}`;
  return createElement('iframe', { src, title: 'Map', style: { border: 0, width: '100%', height: '100%' } });
}
