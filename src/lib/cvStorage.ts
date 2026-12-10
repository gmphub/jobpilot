import { ref, uploadBytes, getDownloadURL, getBlob, deleteObject } from 'firebase/storage';
import { firebaseAuth, firebaseStorage } from './firebase';
import type { CVAsset } from '../types';

async function getStorageRef(cv: CVAsset, userId: string): Promise<ReturnType<typeof ref>> {
  const path = `cvs/${userId}/${cv.id}.pdf`;
  return ref(firebaseStorage, path);
}

export async function uploadCv(cv: CVAsset, localDataUrl: string, fileName: string): Promise<string> {
  const user = firebaseAuth.currentUser;
  if (!user) throw new Error('Not signed in');
  const blob = dataUrlToBlob(localDataUrl);
  const storageRef = await getStorageRef(cv, user.uid);
  await uploadBytes(storageRef, blob, { contentType: 'application/pdf' });
  const downloadUrl = await getDownloadURL(storageRef);
  return downloadUrl;
}

export async function downloadCv(cv: CVAsset): Promise<{ ok: boolean; blob?: Blob }> {
  const user = firebaseAuth.currentUser;
  if (!user || !cv.localDataUrl && !cv.storageUrl) return { ok: false };
  // If we have localDataUrl, return it directly
  if (cv.localDataUrl) return { ok: true, blob: dataUrlToBlob(cv.localDataUrl) };
  // Otherwise fetch from Firebase Storage
  if (cv.storageUrl) {
    try {
      const blob = await (await fetch(cv.storageUrl)).blob();
      return { ok: true, blob };
    } catch {
      return { ok: false };
    }
  }
  return { ok: false };
}

export async function deleteCvStorage(cv: CVAsset): Promise<void> {
  const user = firebaseAuth.currentUser;
  if (!user || !cv.storageUrl) return;
  try {
    const storageRef = await getStorageRef(cv, user.uid);
    await deleteObject(storageRef);
  } catch {
    // ignore - may have already been deleted
  }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, data] = dataUrl.split(',');
  const mime = header?.match(/:(.*?);/)?.[1] ?? 'application/pdf';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
