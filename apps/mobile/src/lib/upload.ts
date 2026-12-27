import { Platform } from 'react-native';
import { env } from './env';
import { supabase } from './supabase';

/**
 * Uploads to a private bucket with real progress (XHR upload events).
 * Native sends the file by URI inside multipart form data, so it is never read into JS memory.
 */
export async function uploadFile(bucket: string, path: string, file: { uri: string; name: string; mime: string }, onProgress: (fraction: number) => void): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Sign in again to upload.');
  const form = new FormData();
  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob();
    form.append('file', new Blob([blob], { type: file.mime }), file.name);
  } else {
    form.append('file', { uri: file.uri, name: file.name, type: file.mime } as unknown as Blob);
  }
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${env.supabaseUrl}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', env.supabaseAnonKey);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(xhr.status === 413 ? 'That file is too large.' : 'Upload failed. Try again.')));
    xhr.onerror = () => reject(new Error('Network error while uploading.'));
    xhr.send(form);
  });
}
