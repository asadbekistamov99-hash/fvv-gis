const MAX_IMAGE_SIDE_PX = 1280;
const JPEG_QUALITY = 0.72;
const UPLOAD_TYPES = ['image/jpeg', 'image/png'];

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Reads a file as a data URL, downscaling photos because everything is kept in localStorage (~5 MB). */
export async function readAttachmentFile(file: File): Promise<string> {
  const original = await readAsDataUrl(file);
  if (!file.type.startsWith('image/')) return original;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_SIDE_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return original;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const compressed = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    // The server accepts no other image types.
    const isAccepted = UPLOAD_TYPES.includes(file.type);
    return compressed.length < original.length || !isAccepted ? compressed : original;
  } catch {
    return original;
  }
}

/** False for a photo the browser could not decode and convert, such as HEIC. */
export function isUploadablePhoto(dataUrl: string): boolean {
  return UPLOAD_TYPES.some((type) => dataUrl.startsWith(`data:${type};base64,`));
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, data] = dataUrl.split(',', 2);
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: head.slice('data:'.length).split(';')[0] });
}
