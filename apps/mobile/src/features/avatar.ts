import * as ImagePicker from 'expo-image-picker';
import { supabase } from '@/lib/supabase';
import { uploadFile } from '@/lib/upload';

export interface PickedPhoto {
  uri: string;
  mime: string;
}

/** The avatars bucket refuses anything larger, or of another type. */
const MAX_BYTES = 5 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * Takes or picks a photo and lets the member crop and move it to a square, with the phone's own screens.
 * Null when they changed their mind. The camera permission is asked for here, never earlier.
 */
export async function pickPhoto(source: 'camera' | 'library'): Promise<PickedPhoto | null> {
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.7, exif: false };
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error('SINC cannot use the camera. Allow it in your phone’s settings, or choose a photo instead.');
  }
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const photo = result.canceled ? null : result.assets[0];
  if (!photo) return null;
  const mime = photo.mimeType ?? 'image/jpeg';
  if (!EXTENSIONS[mime]) throw new Error('Choose a JPG, PNG or WebP photo.');
  if (photo.fileSize && photo.fileSize > MAX_BYTES) throw new Error('That photo is too large. Choose one under 5 MB.');
  return { uri: photo.uri, mime };
}

/** Uploads the photo and puts it on the profile. */
export async function saveAvatar(userId: string, photo: PickedPhoto): Promise<void> {
  const name = `${Date.now()}.${EXTENSIONS[photo.mime]}`;
  const path = `avatars/${userId}/${name}`;
  await uploadFile('avatars', path, { uri: photo.uri, name, mime: photo.mime }, () => undefined);
  await setAvatarUrl(userId, supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl);
}

export const removeAvatar = (userId: string): Promise<void> => setAvatarUrl(userId, null);

async function setAvatarUrl(userId: string, avatar_url: string | null): Promise<void> {
  const { error } = await supabase.from('profiles').update({ avatar_url, updated_at: new Date().toISOString() }).eq('id', userId);
  if (error) throw error;
}

/** Usernames can change; the database refuses one someone else has. */
export async function saveUsername(userId: string, username: string): Promise<void> {
  const { error } = await supabase.from('profiles').update({ username, updated_at: new Date().toISOString() }).eq('id', userId);
  if (error?.code === '23505') throw new Error('Someone just took this username. Choose another one.');
  if (error) throw error;
}
