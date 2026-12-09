import { db } from "./db";

export const PHOTO_MAX_UPLOAD = 2 * 1024 * 1024; // what the member may pick (checked on the phone)
const STORED_MAX = 400 * 1024;                     // after the phone shrinks it; anything bigger was not resized by us

/** Check the bytes really are an image we accept (don't trust the file name or the browser's label). */
function sniff(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

export async function savePhoto(personId: string, file: File) {
  if (!file || file.size === 0) throw new Error("Pick a photo first.");
  if (file.size > STORED_MAX) throw new Error("That photo is too large. Please pick one under 2 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime) throw new Error("Please use a JPG, PNG or WebP photo.");
  await db.personPhoto.upsert({ where: { personId }, update: { mime, data: Buffer.from(bytes) }, create: { personId, mime, data: Buffer.from(bytes) } });
  await db.person.update({ where: { id: personId }, data: { photoVersion: Math.floor(Date.now() / 1000) } }); // new URL every time, so no stale cached picture
}

export async function removePhoto(personId: string) {
  await db.personPhoto.deleteMany({ where: { personId } });
  await db.person.update({ where: { id: personId }, data: { photoVersion: 0 } });
}
