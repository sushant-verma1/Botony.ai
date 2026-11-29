import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import { prisma } from "../config/db.js";
import { MAX_IMAGE_BYTES, MAX_IMAGE_DIMENSION, MAX_IMAGE_PIXELS, MAX_STORED_IMAGE_DIMENSION, MAX_PDF_BYTES } from "../config/attachments.js";
import { AttachmentError, findImageMetadataMarker } from "./attachment.service.js";

type Bucket = { put(key: string, data: Uint8Array, options: object): Promise<unknown>; get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>; delete(key: string): Promise<void> };
type Images = { info(stream: ReadableStream): Promise<{width: number; height: number}>; input(stream: ReadableStream): { transform(options: object): { output(options: object): Promise<{response(): Response}> } } };
type Bindings = { PHOTO_BUCKET?: Bucket; IMAGES?: Images };
const context = new AsyncLocalStorage<Bindings>();
export function withPhotoBindings<T>(bindings: Bindings, fn: () => T): T { return context.run(bindings, fn); }
export function isR2Photo(key: string): boolean { return key.startsWith("r2-photos/"); }
export function isR2Document(key: string): boolean { return key.startsWith("r2-documents/"); }
export function isR2Attachment(key: string): boolean { return isR2Photo(key) || isR2Document(key); }
function bindings(): { bucket: Bucket; images: Images } {
  const current = context.getStore();
  if (!current?.PHOTO_BUCKET || !current.IMAGES) throw new AttachmentError("Photo storage is unavailable.", 503);
  return { bucket: current.PHOTO_BUCKET, images: current.IMAGES };
}
function stream(bytes: Uint8Array): ReadableStream { return new Blob([new Uint8Array(bytes)]).stream(); }
export async function createR2Photo(userId: string, bytes: Buffer, mime: string) {
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new AttachmentError("Photo size is not allowed.", 400);
  const detected = await fileTypeFromBuffer(bytes);
  if (!detected || detected.mime !== mime || !["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new AttachmentError("Photo type does not match its contents.", 400);
  const { bucket, images } = bindings();
  let transformed: Buffer, width: number, height: number;
  try {
    const original = await images.info(stream(bytes));
    if (!original.width || !original.height || original.width > MAX_IMAGE_DIMENSION || original.height > MAX_IMAGE_DIMENSION || original.width * original.height > MAX_IMAGE_PIXELS) throw new AttachmentError("Photo dimensions are too large.", 400);
    const out = await images.input(stream(bytes)).transform({ width: MAX_STORED_IMAGE_DIMENSION, height: MAX_STORED_IMAGE_DIMENSION, fit: "scale-down" }).output({ format: "image/jpeg", quality: 85, anim: false });
    const response = out.response();
    if (!response.ok) throw new Error("Image conversion failed");
    transformed = Buffer.from(await response.arrayBuffer());
    const kind = await fileTypeFromBuffer(transformed);
    if (!transformed.length || transformed.length > MAX_IMAGE_BYTES || kind?.mime !== "image/jpeg" || findImageMetadataMarker(transformed, "jpg")) throw new Error("Image conversion did not produce a safe photo");
    const info = await images.info(stream(transformed));
    width = info.width; height = info.height;
    if (!width || !height || width > MAX_STORED_IMAGE_DIMENSION || height > MAX_STORED_IMAGE_DIMENSION) throw new Error("Converted image dimensions invalid");
  } catch (error) {
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError("Could not process the photo. Please try a different image.", 422);
  }
  const key = `r2-photos/${userId}/${randomUUID()}.jpg`;
  await bucket.put(key, transformed, { httpMetadata: { contentType: "image/jpeg" } });
  try {
    return await prisma.attachment.create({ data: { userId, kind: "IMAGE", status: "READY", mimeType: "image/jpeg", bytes: transformed.length, width, height, publicId: key, resourceType: "image", folder: "r2-photos", scanner: "none" } });
  } catch (error) { await bucket.delete(key); throw error; }
}
export async function readR2Photo(key: string): Promise<Buffer> {
  const { bucket } = bindings(); const obj = await bucket.get(key);
  if (!obj) throw new AttachmentError("Photo is unavailable.", 404);
  return Buffer.from(await obj.arrayBuffer());
}
export async function deleteR2Photo(key: string): Promise<void> { await bindings().bucket.delete(key); }

export async function createR2Document(userId: string, bytes: Buffer, mime: string) {
  if (mime !== "application/pdf" || !bytes.length || bytes.length > MAX_PDF_BYTES) throw new AttachmentError("PDF size or type is not allowed.", 400);
  const detected = await fileTypeFromBuffer(bytes);
  if (detected?.mime !== "application/pdf" || bytes.subarray(0, 5).toString("latin1") !== "%PDF-" || !bytes.subarray(Math.max(0, bytes.length - 1024)).toString("latin1").includes("%%EOF")) {
    throw new AttachmentError("This file is not a valid PDF.", 400);
  }
  const { bucket } = bindings();
  const key = `r2-documents/${userId}/${randomUUID()}.pdf`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
  try {
    return await prisma.attachment.create({ data: { userId, kind: "DOCUMENT", status: "READY", mimeType: "application/pdf", bytes: bytes.length, publicId: key, resourceType: "raw", folder: "r2-documents", scanner: "none" } });
  } catch (error) { await bucket.delete(key); throw error; }
}
