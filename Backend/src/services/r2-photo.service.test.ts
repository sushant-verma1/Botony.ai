import { describe, it, expect, vi, beforeEach } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), sniff: vi.fn(), marker: vi.fn() }));
vi.mock("../config/db.js", () => ({ prisma: { attachment: { create: mocks.create } } }));
vi.mock("file-type", () => ({ fileTypeFromBuffer: mocks.sniff }));
vi.mock("./attachment.service.js", () => ({ AttachmentError: class extends Error { constructor(message: string, public status = 400) { super(message); } }, findImageMetadataMarker: mocks.marker }));
import { createR2Photo, createR2Document, readR2Photo, deleteR2Photo, withPhotoBindings } from "./r2-photo.service.js";

describe("private photo storage", () => {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  let bucket: { put: ReturnType<typeof vi.fn>; get: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
  let images: { info: ReturnType<typeof vi.fn>; input: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    vi.resetAllMocks();
    bucket = { put: vi.fn().mockResolvedValue({}), get: vi.fn().mockResolvedValue({ arrayBuffer: async () => new Uint8Array(bytes).buffer }), delete: vi.fn().mockResolvedValue(undefined) };
    images = { info: vi.fn().mockResolvedValue({ width: 20, height: 20 }), input: vi.fn().mockReturnValue({ transform: () => ({ output: async () => ({ response: () => new Response(new Uint8Array(bytes)) }) }) }) };
    mocks.sniff.mockResolvedValue({ mime: "image/jpeg" }); mocks.marker.mockReturnValue(null); mocks.create.mockResolvedValue({ id: "photo", status: "READY" });
  });
  it("stores only a validated, re-encoded photo in private storage", async () => {
    const result = await withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, () => createR2Photo("user-1", bytes, "image/jpeg"));
    expect(result.status).toBe("READY"); expect(bucket.put).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: "user-1", status: "READY", scanner: "none", publicId: expect.stringMatching(/^r2-photos\/user-1\//) }) }));
  });
  it("rejects a type mismatch before storing it", async () => {
    await expect(withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, () => createR2Photo("user-1", bytes, "image/png"))).rejects.toThrow(/type/);
    expect(bucket.put).not.toHaveBeenCalled();
  });
  it("rejects metadata that survived transformation", async () => {
    mocks.marker.mockReturnValue("EXIF");
    await expect(withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, () => createR2Photo("user-1", bytes, "image/jpeg"))).rejects.toThrow(/process/);
    expect(bucket.put).not.toHaveBeenCalled();
  });
  it("removes a newly stored object if database creation fails", async () => {
    mocks.create.mockRejectedValue(new Error("db error"));
    await expect(withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, () => createR2Photo("user-1", bytes, "image/jpeg"))).rejects.toThrow("db error");
    expect(bucket.delete).toHaveBeenCalledOnce();
  });
  it("reads and deletes within the request binding", async () => {
    await withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, async () => { expect(await readR2Photo("key")).toEqual(bytes); await deleteR2Photo("key"); });
    expect(bucket.delete).toHaveBeenCalledWith("key");
  });
  it("stores a checked PDF in the private bucket", async () => {
    const pdf = Buffer.from("%PDF-1.4\nexample\n%%EOF");
    mocks.sniff.mockResolvedValue({ mime: "application/pdf" });
    await withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, () => createR2Document("user-1", pdf, "application/pdf"));
    expect(bucket.put).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ kind: "DOCUMENT", status: "READY", publicId: expect.stringMatching(/^r2-documents\/user-1\//) }) }));
  });
  it("rejects malformed or oversized PDFs without storing them", async () => {
    mocks.sniff.mockResolvedValue({ mime: "application/pdf" });
    await expect(withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, () => createR2Document("user-1", Buffer.from("%PDF-1.4\nno trailer"), "application/pdf"))).rejects.toThrow(/valid PDF/);
    await expect(withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, () => createR2Document("user-1", Buffer.alloc(12 * 1024 * 1024 + 1), "application/pdf"))).rejects.toThrow(/size/);
    expect(bucket.put).not.toHaveBeenCalled();
  });
  it("deletes a PDF object if recording it fails", async () => {
    mocks.sniff.mockResolvedValue({ mime: "application/pdf" }); mocks.create.mockRejectedValue(new Error("database unavailable"));
    await expect(withPhotoBindings({ PHOTO_BUCKET: bucket, IMAGES: images } as never, () => createR2Document("user-1", Buffer.from("%PDF-1.4\n%%EOF"), "application/pdf"))).rejects.toThrow("database unavailable");
    expect(bucket.delete).toHaveBeenCalledOnce();
  });

});
