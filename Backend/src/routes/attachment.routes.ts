import Express from "express";
import { protect } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { attachmentSignatureSchema } from "../validation/validate.js";
import { attachmentLimiter } from "../middleware/rateLImit.middleware.js";
import {
  createAttachmentSignatureController,
  confirmAttachmentController,
  getAttachmentController,
  deleteAttachmentController,
  uploadPhotoController,
  uploadDocumentController,
} from "../controllers/attachment.controller.js";

const attachmentRouter = Express.Router();
attachmentRouter.post("/photo", attachmentLimiter, protect, Express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "8mb" }), uploadPhotoController);
attachmentRouter.post("/document", attachmentLimiter, protect, Express.raw({ type: "application/pdf", limit: "12mb" }), uploadDocumentController);

attachmentRouter.post(
  "/signature",
  attachmentLimiter,
  protect,
  validate(attachmentSignatureSchema),
  createAttachmentSignatureController,
);
attachmentRouter.post(
  "/:id/confirm",
  attachmentLimiter,
  protect,
  confirmAttachmentController,
);
attachmentRouter.get("/:id", protect, getAttachmentController);
attachmentRouter.delete("/:id", protect, deleteAttachmentController);

export default attachmentRouter;
