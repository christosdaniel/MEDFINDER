// Shows a private file (a prescription photo). The picture is fetched with the login token,
// never through a public link. Phones pass the token as a header; the web build fetches the
// bytes and shows them from a short-lived local address that is released when the screen closes.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, View, type ImageStyle, type StyleProp } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { auth, privateFileUrl } from '../lib/api';
import { colors } from '../lib/theme';
import { Text } from './Text';

export default function PrivateImage({ fileId, mime, style }: { fileId: string; mime?: string | null; style?: StyleProp<ImageStyle> }) {
  const [webUrl, setWebUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const isPdf = mime === 'application/pdf';

  useEffect(() => {
    if (Platform.OS !== 'web' || isPdf) return;
    let url: string | null = null; let live = true;
    fetch(privateFileUrl(fileId), { headers: { Authorization: `Bearer ${auth.get()}` } })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => { url = URL.createObjectURL(b); if (live) setWebUrl(url); })
      .catch(() => live && setFailed(true));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [fileId, isPdf]);

  if (isPdf || failed) {
    return (
      <View style={[{ alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tint2, gap: 4 }, style as any]}>
        <Ionicons name={isPdf ? 'document-text-outline' : 'image-outline'} size={28} color={colors.green3} />
        <Text style={{ fontSize: 11, color: colors.muted }}>{isPdf ? 'PDF' : "Can't show"}</Text>
      </View>
    );
  }
  if (Platform.OS === 'web') {
    return webUrl ? <Image source={{ uri: webUrl }} style={style} resizeMode="cover" /> : <View style={[{ alignItems: 'center', justifyContent: 'center' }, style as any]}><ActivityIndicator color={colors.accent} /></View>;
  }
  return <Image source={{ uri: privateFileUrl(fileId), headers: { Authorization: `Bearer ${auth.get()}` } }} style={style} resizeMode="cover" onError={() => setFailed(true)} />;
}

/** Web only: open a private PDF or photo in full in a new tab (fetched with the login token). */
export async function openPrivateFile(fileId: string) {
  if (Platform.OS !== 'web') return;
  const r = await fetch(privateFileUrl(fileId), { headers: { Authorization: `Bearer ${auth.get()}` } });
  if (!r.ok) throw new Error('Could not open the file');
  const url = URL.createObjectURL(await r.blob());
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
