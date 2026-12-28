import { useState } from 'react';
import { uploadProfilePhoto } from './profileService';

const MAX_BYTES = 5 * 1024 * 1024; // the avatars bucket's limit

/** Uploads a chosen profile photo. The profile only ever gets the address of a photo that was really stored. */
export function usePhotoUpload(userId: string | undefined, type: 'avatar' | 'professional', onDone: (url: string) => void, onError: (message: string | null) => void) {
  const [uploading, setUploading] = useState(false);

  const onChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so that choosing the same file again is noticed
    if (!file || !userId) return;
    if (file.size > MAX_BYTES) return onError('The photo must be smaller than 5 MB.');
    onError(null);
    setUploading(true);
    try {
      onDone(await uploadProfilePhoto(file, userId, type));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'The photo could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };

  return { uploading, onChange };
}
