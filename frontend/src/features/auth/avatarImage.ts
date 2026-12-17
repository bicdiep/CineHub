/**
 * B002: an avatar is shown at about 100 px, but a phone photo is several MB and the upload to the
 * file storage is slow (a 1 MB file took ~14 s). The image is scaled down in the browser before it
 * is sent, so the upload is small and fast. The server still checks the real content and size.
 */
export const AVATAR_MAX_SIDE = 512;
/** A file this small and this narrow is sent as it is. */
const KEEP_AS_IS_BYTES = 200 * 1024;

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Returns a smaller WEBP (or JPEG) copy of the image, or the original file when it is already
 * small, cannot be decoded here, or would not get smaller.
 */
export async function prepareAvatarUpload(file: File): Promise<File> {
  try {
    if (typeof createImageBitmap !== 'function') return file;
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const scale = Math.min(1, AVATAR_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      if (scale === 1 && file.size <= KEEP_AS_IS_BYTES) return file;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) return file;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      // WEBP keeps transparency; a browser that cannot write WEBP silently returns PNG, so fall
      // back to JPEG on a white background.
      let blob = await toBlob(canvas, 'image/webp', 0.85);
      let extension = 'webp';
      if (blob?.type !== 'image/webp') {
        context.globalCompositeOperation = 'destination-over';
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        blob = await toBlob(canvas, 'image/jpeg', 0.85);
        extension = 'jpg';
      }
      if (!blob || blob.size === 0 || blob.size >= file.size) return file;
      const base = file.name.replace(/\.[^.]+$/, '') || 'avatar';
      return new File([blob], `${base}.${extension}`, { type: blob.type });
    } finally {
      bitmap.close();
    }
  } catch {
    return file; // cannot be decoded here: let the server decide
  }
}
