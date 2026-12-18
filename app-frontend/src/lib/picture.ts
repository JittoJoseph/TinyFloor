import { PICTURE_MAX, PICTURE_SIZE } from "shared-protocol/profile";

/**
 * A photo picked for a profile picture, made ready to send: the middle square
 * of it, 256 px, as WebP (JPEG where a browser can't make WebP). Shrunk here,
 * so what goes up is a few tens of kilobytes whatever was picked.
 */
export async function preparePicture(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PICTURE_SIZE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no_canvas");
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
  bitmap.close();
  for (const [type, quality] of [
    ["image/webp", 0.86],
    ["image/jpeg", 0.86],
    ["image/jpeg", 0.7],
  ] as const) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    if (blob && blob.type === type && blob.size <= PICTURE_MAX) return blob;
  }
  throw new Error("too_big");
}
