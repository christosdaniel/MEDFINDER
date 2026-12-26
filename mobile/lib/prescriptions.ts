// Picking and uploading a prescription: take a photo, choose a photo, or choose a PDF.
import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { api, type Rx } from './api';
import { show } from './dialog';

export type RxSource = 'camera' | 'library' | 'pdf';
type Picked = { uri: string; file?: File | null; mimeType?: string | null; fileName?: string | null; name?: string | null };

export async function pickFile(source: RxSource): Promise<Picked | null> {
  if (source === 'pdf') {
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false });
    return r.canceled ? null : r.assets[0];
  }
  // No square crop: a prescription must be readable in full.
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85 };
  if (source === 'camera' && Platform.OS !== 'web') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) { show('Camera not allowed', 'Allow camera access for MedFinder in your phone settings to photograph your prescription.'); return null; }
    const r = await ImagePicker.launchCameraAsync(options);
    return r.canceled ? null : r.assets[0];
  }
  if (Platform.OS !== 'web') {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { show('Photos not allowed', 'Allow photo access for MedFinder in your phone settings to choose a picture.'); return null; }
  }
  const r = await ImagePicker.launchImageLibraryAsync(options);
  return r.canceled ? null : r.assets[0];
}

/** Pick a prescription and save it (encrypted on the server). Null if the patient cancelled. */
export async function addPrescription(source: RxSource, label?: string): Promise<Rx | null> {
  const asset = await pickFile(source);
  if (!asset) return null;
  const r = await api.upload<{ prescription: Rx }>('/patient/prescriptions', asset, 'file', label ? { label } : {});
  return r.prescription;
}

export const RX_STATUS_TEXT: Record<string, string> = {
  pending: 'Waiting for the pharmacist',
  checked: 'Prescription checked',
  approved_without: 'Approved by the pharmacist',
};
