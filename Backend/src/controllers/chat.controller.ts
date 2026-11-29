import Express from "express";
import type { Conversation, Message } from "@prisma/client";
import { prisma } from "../config/db.js";
import {
  detectEmergency,
  getEmergencyResponse,
} from "../utils/safety.util.js";
import {
  startConversationWithFirstMessage,
  DraftConflictError,
} from "../services/conversation.service.js";
import {
  streamResponse,
  AIServiceError,
  AIStreamInterruptedError,
} from "../services/ai/index.js";
import type {
  AIMessage,
  AIAttachmentContent,
  AIStreamEvent,
} from "../services/ai/index.js";
import { openEventStream, sendEvent } from "../utils/sse.util.js";
import {
  validateAttachmentsForMessage,
  bindAttachmentsToMessage,
  isDocumentAttachment,
  getAiImageSource,
  deleteAttachment,
  extractPdfText,
  AttachmentError,
} from "../services/attachment.service.js";
import logger from "../services/logger.js";
import { buildVerifiedMemoryContext } from "../services/memory.service.js";
import { buildReportContext, validateReportCitations } from "../services/report-context.service.js";
import { buildHealthContext } from "../services/health-context.service.js";
import {
  AgentActionError,
  draftMedicationScheduleFromRequest,
} from "../services/agent/medication-schedule-agent.service.js";
import { discoverToolCall } from "../services/agent/tool-discovery.service.js";
import {
  draftMedicineScheduleMutation,
  MedicineScheduleMutationError,
} from "../services/agent/medicine-schedule-mutation.service.js";
import { listMedicineSchedules, MedicationError } from "../services/medication.service.js";
import { createTemporalContext } from "../services/temporal-context.service.js";
import { isProduction } from "../config/config.js";

const SCHEDULE_CLARIFICATION_PREFIX = "To set up this medication reminder, I still need";

interface ScheduleHistoryMessage {
  role: string;
  content: string;
}

function isScheduleClarification(message: ScheduleHistoryMessage | undefined): boolean {
  return message?.role === "assistant" && message.content.startsWith(SCHEDULE_CLARIFICATION_PREFIX);
}

/**
 * A clarification is part of the same request, not a fresh chat topic. Keep
 * only patient messages since the most recent ordinary assistant response so
 * the planner receives the original request plus every supplied detail.
 */
export function scheduleRequestWithFollowUp(
  content: string,
  history: ScheduleHistoryMessage[],
): string | null {
  if (!isScheduleClarification(history[history.length - 1])) return null;

  let boundary = -1;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.role === "assistant" && !isScheduleClarification(message)) {
      boundary = index;
      break;
    }
  }
  const earlierPatientMessages = history
    .slice(boundary + 1)
    .filter((message) => message.role === "user")
    .map((message) => message.content);
  return [...earlierPatientMessages, content].join("\n");
}

/**
 * Routing telemetry intentionally stores only IDs and decisions, never the
 * patient's message text or medical details. A telemetry write must not make
 * chat unavailable, so its failure is logged and the request continues.
 */
async function recordToolRoutingAudit(
  userId: string,
  conversationId: string,
  toolName: string,
  source: "native_function_call" | "deterministic_fallback" | "active_workflow" | "none",
) {
  try {
    await prisma.auditEvent.create({
      data: {
        userId,
        action: toolName === "none" ? "AGENT_TOOL_NOT_SELECTED" : "AGENT_TOOL_SELECTED",
        resourceType: "Conversation",
        resourceId: conversationId,
        metadata: { toolName, source },
      },
    });
  } catch (error) {
    logger.error("Agent tool routing audit write failed", {
      conversationId,
      toolName,
      source,
      errorName: error instanceof Error ? error.name : "unknown",
    });
  }
}

function scheduleAgentReply(
  result: Awaited<ReturnType<typeof draftMedicationScheduleFromRequest>>,
): string {
  if (result.kind === "clarification") {
    return result.question.startsWith(SCHEDULE_CLARIFICATION_PREFIX)
      ? result.question
      : `${SCHEDULE_CLARIFICATION_PREFIX} clarification: ${result.question}`;
  }
  return "I prepared a medication reminder schedule. Please review the details and confirm it if they are correct.";
}

export const newChatController = async (
  req: Express.Request,
  res: Express.Response,
) => {
  const user = req.user;
  if (!user) {
    return res.status(401).json({
      message: "Unauthorized",
    });
  }
  logger.info("New chat requested", { userId: user.userId });

  const conversation = await prisma.conversation.create({
    data: {
      userId: user.userId,
      title: "New chat",
    },
  });

  logger.info("Conversation created", {
    conversationId: conversation.id,
    userId: user.userId,
  });

  return res.json({
    conversationId: conversation.id,
    message: "New chat created successfully",
  });
};

export const listConversationsController = async (
  req: Express.Request,
  res: Express.Response,
) => {
  const conversations = await prisma.conversation.findMany({
    where: { userId: req.user.userId },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      title: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  return res.json({ conversations });
};

export const renameConversationController = async (
  req: Express.Request<{ chatid: string }>,
  res: Express.Response,
) => {
  const conversationId = req.params.chatid;
  const { title } = req.body;

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { userId: true },
  });

  if (!conversation) {
    return res.status(404).json({ message: "Conversation not found" });
  }

  if (conversation.userId !== req.user.userId) {
    logger.warn("Unauthorized rename attempt", {
      userId: req.user.userId,
      conversationId,
    });
    return res.status(403).json({ message: "Not allowed" });
  }

  const updated = await prisma.conversation.update({
    where: { id: conversationId },
    data: { title },
    select: { id: true, title: true },
  });

  logger.info("Conversation renamed", {
    userId: req.user.userId,
    conversationId,
  });

  return res.json({ conversationId: updated.id, title: updated.title });
};

export const deleteConversationController = async (
  req: Express.Request<{ chatid: string }>,
  res: Express.Response,
) => {
  const conversationId = req.params.chatid;

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { userId: true },
  });

  if (!conversation) {
    return res.status(404).json({ message: "Conversation not found" });
  }

  if (conversation.userId !== req.user.userId) {
    logger.warn("Unauthorized delete attempt", {
      userId: req.user.userId,
      conversationId,
    });
    return res.status(403).json({ message: "Not allowed" });
  }

  // Remove private R2 objects before cascading their attachment records.
  const photos = await prisma.attachment.findMany({
    where: { userId: req.user.userId, OR: [{ publicId: { startsWith: "r2-photos/" } }, { publicId: { startsWith: "r2-documents/" } }], message: { conversationId } },
    select: { id: true },
  });
  for (const photo of photos) await deleteAttachment(req.user.userId, photo.id);
  await prisma.conversation.delete({ where: { id: conversationId } });

  logger.info("Conversation deleted", {
    userId: req.user.userId,
    conversationId,
  });

  return res.json({ message: "Conversation deleted successfully" });
};

export const messageController = async (
  req: Express.Request<{ chatid?: string }>,
  res: Express.Response,
) => {
  // Capture the instant once for routing, planning, retries and the final
  // response. The browser contributes only its IANA zone, never its clock.
  const temporalContext = createTemporalContext(req.get("X-Botony-Timezone"));
  // Present for POST /:chatid/message, absent for POST /message — the
  // no-conversation-yet path, where body.draftId stands in for it.
  const paramConversationId = req.params.chatid;
  const { content, attachmentIds = [], draftId } = req.body;
  const handlerStartedAt = Date.now();
  logger.info("Message received", {
    userId: req.user.userId,
    conversationId: paramConversationId,
    contentLength: content?.length,
  });

  if (!content || !content.trim()) {
    logger.warn("Empty message rejected", { userId: req.user.userId });
    return res.status(400).json({ message: "content is required" });
  }

  if (content.length > 3000) {
    logger.warn("Message too long", {
      userId: req.user.userId,
      length: content.length,
    });
    return res
      .status(400)
      .json({ message: "Message too long (max 3000 chars)" });
  }

  let conversation: Conversation | undefined;

  if (paramConversationId) {
    const found = await prisma.conversation.findUnique({
      where: { id: paramConversationId },
    });

    if (!found) {
      logger.warn("Conversation not found", {
        conversationId: paramConversationId,
      });
      return res.status(404).json({ message: "Conversation not found" });
    }

    if (found.userId !== req.user.userId) {
      logger.warn("Unauthorized access attempt", {
        userId: req.user.userId,
        conversationId: paramConversationId,
      });
      return res.status(403).json({ message: "Not allowed" });
    }

    conversation = found;
  }

  let validatedAttachments;
  try {
    validatedAttachments = await validateAttachmentsForMessage(
      req.user.userId,
      attachmentIds,
    );
  } catch (error) {
    if (error instanceof AttachmentError) {
      return res.status(error.status).json({ message: error.message });
    }
    throw error;
  }

  const isEmergency = detectEmergency(content);

  // Set only on the draft path: the first message of a brand-new
  // conversation, already persisted (and its attachments already bound) by
  // the time this line finishes.
  let draftUserMessage: Message | undefined;
  let replayed = false;

  if (!conversation) {
    try {
      const result = await startConversationWithFirstMessage({
        userId: req.user.userId,
        content,
        attachmentIds,
        emergencyDetected: isEmergency,
        draftId,
      });
      conversation = result.conversation;
      draftUserMessage = result.userMessage;
      replayed = result.replayed;
    } catch (error) {
      if (error instanceof DraftConflictError) {
        return res.status(409).json({ message: error.message });
      }
      if (error instanceof AttachmentError) {
        return res.status(error.status).json({ message: error.message });
      }
      throw error;
    }
  }

  // The existing-conversation path keeps using the route param exactly as
  // before; only the draft path's freshly created id is new.
  const conversationId = paramConversationId ?? conversation.id;

  // Development convenience only. Production treats this as normal chat text;
  // billing/entitlements must never be granted from a message command.
  if (!isProduction && content.trim().toLowerCase() === "/premium") {
    const userMessage = draftUserMessage ?? await prisma.message.create({
      data: { conversationId, content, role: "user", userId: req.user.userId, emergencyDetected: false },
    });
    const assistantMessage = await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: req.user.userId }, data: { isPremium: true } });
      return tx.message.create({
        data: {
          conversationId,
          content: "Premium is active for this development account.",
          role: "assistant",
          userId: req.user.userId,
        },
      });
    });
    logger.info("Development premium command activated", { userId: req.user.userId, conversationId });
    openEventStream(res);
    sendEvent(res, "start", { provider: "development" });
    sendEvent(res, "delta", { text: assistantMessage.content });
    sendEvent(res, "done", { conversationId, messageId: userMessage.id, assistantMessageId: assistantMessage.id, type: "normal" });
    return res.end();
  }

  if (replayed) {
    // The draftId was already used. If it already produced a reply, this is
    // a plain retry of a request that already succeeded — send the same
    // answer back rather than asking the model again. If it has not (the
    // original request is still streaming, or died before persisting a
    // reply), fall through and produce one now using the message that
    // already exists.
    const existingAssistantMessage = await prisma.message.findFirst({
      where: { conversationId, role: "assistant" },
      orderBy: { createdAt: "asc" },
    });

    if (existingAssistantMessage && draftUserMessage) {
      openEventStream(res);
      sendEvent(res, "start", {
        provider: draftUserMessage.emergencyDetected ? "safety" : "cache",
      });
      sendEvent(res, "delta", { text: existingAssistantMessage.content });
      sendEvent(res, "done", {
        conversationId,
        messageId: draftUserMessage.id,
        assistantMessageId: existingAssistantMessage.id,
        type: draftUserMessage.emergencyDetected ? "emergency" : "normal",
      });
      return res.end();
    }
  }

  if (isEmergency) {
    logger.warn("Emergency detected", {
      userId: req.user.userId,
      conversationId,
    });
    const emergencyResponse = getEmergencyResponse();

    let userMessage: Message;
    let assistantMessage: Message;

    if (draftUserMessage) {
      // The draft path already created and bound the user message; only the
      // canned reply and the conversation status are still needed.
      userMessage = draftUserMessage;
      assistantMessage = await prisma.$transaction(async (tx) => {
        const assistantMessage = await tx.message.create({
          data: {
            conversationId,
            content: emergencyResponse,
            role: "assistant",
            userId: req.user.userId,
            emergencyDetected: true,
          },
        });

        await tx.conversation.update({
          where: { id: conversationId },
          data: { status: "emergency" },
        });

        return assistantMessage;
      });
    } else {
      const result = await prisma.$transaction(async (tx) => {
        const userMessage = await tx.message.create({
          data: {
            conversationId,
            content,
            role: "user",
            userId: req.user.userId,
            emergencyDetected: true,
          },
        });

        const assistantMessage = await tx.message.create({
          data: {
            conversationId,
            content: emergencyResponse,
            role: "assistant",
            userId: req.user.userId,
            emergencyDetected: true,
          },
        });

        await tx.conversation.update({
          where: { id: conversationId },
          data: { status: "emergency" },
        });

        return { userMessage, assistantMessage };
      });

      userMessage = result.userMessage;
      assistantMessage = result.assistantMessage;

      // Patient safety first: the emergency response must reach the user
      // even if attaching their files fails, so this is logged rather than
      // thrown.
      try {
        await bindAttachmentsToMessage(attachmentIds, userMessage.id);
      } catch (error) {
        logger.warn("Could not bind attachments to an emergency message", {
          conversationId,
          userId: req.user.userId,
          message: error instanceof Error ? error.message : "unknown",
        });
      }
    }

    logger.info("Emergency response sent", {
      conversationId,
    });

    // Sent over the same SSE contract as a model answer so the client has a
    // single path. The text is canned, so it is one delta.
    openEventStream(res);
    sendEvent(res, "start", { provider: "safety" });
    sendEvent(res, "delta", { text: emergencyResponse });
    sendEvent(res, "done", {
      conversationId,
      messageId: userMessage.id,
      assistantMessageId: assistantMessage.id,
      type: "emergency",
    });
    return res.end();
  }

  try {
    const recentScheduleHistory = await prisma.message.findMany({
      where: { conversationId },
      select: { id: true, role: true, content: true },
      orderBy: { createdAt: "desc" },
      take: 13,
    }) ?? [];
    const scheduleHistory = recentScheduleHistory
      .filter((message) => !draftUserMessage || message.id !== draftUserMessage.id)
      .slice(0, 12)
      .reverse();
    const pendingScheduleRun = await prisma.agentRun.findFirst({
      where: {
        userId: req.user.userId,
        conversationId,
        intent: "draft_medication_schedule",
        status: "BLOCKED",
        expiresAt: { gt: new Date() },
      },
      select: { id: true, missingFields: true, revision: true },
      orderBy: { createdAt: "desc" },
    });
    const toolHistory: AIMessage[] = [
      ...scheduleHistory.map((message) => ({
        role: message.role === "assistant" ? "assistant" as const : "user" as const,
        content: message.content,
      })),
      ...(pendingScheduleRun ? [{
        role: "assistant" as const,
        content: `SERVER-SUPPLIED ACTIVE WORKFLOW: medication reminder setup is awaiting ${pendingScheduleRun.missingFields.join(", ") || "details"}. Continue it only if the latest patient message supplies those details; otherwise respond to the patient's actual request.`,
      }] : []),
      { role: "user", content },
    ];
    const pendingScheduleRequest = scheduleRequestWithFollowUp(content, scheduleHistory);
    // Once the planner has asked for details, short replies such as "8 PM"
    // continue the known workflow without relying on another model tool call.
    const continuePendingSchedule = Boolean(
      validatedAttachments.length === 0 && pendingScheduleRun &&
      !/\b(?:cancel|stop|never\s*mind)\b/i.test(content) &&
      !content.includes("?") &&
      !/^(?:what|why|how|where|who|when|can|could|should|is|are|do|does)\b/i.test(content.trim()) &&
      isScheduleClarification(scheduleHistory[scheduleHistory.length - 1]),
    );
    let discovery: Awaited<ReturnType<typeof discoverToolCall>> = null;
    const [memoryResult, reportResult, healthResult] = await Promise.allSettled([
      buildVerifiedMemoryContext(req.user.userId, content),
      buildReportContext(
        req.user.userId,
        [...scheduleHistory.slice(-2).map((message) => message.content), content].join("\n"),
      ),
      buildHealthContext(req.user.userId, content),
    ]);
    if (memoryResult.status === "rejected") {
      logger.error("Patient memory retrieval failed", { userId: req.user.userId, conversationId });
    }
    if (reportResult.status === "rejected") {
      logger.error("Patient report retrieval failed", { userId: req.user.userId, conversationId });
    }
    const discoveryPatientContext = [
      memoryResult.status === "fulfilled" ? memoryResult.value : "Patient memory could not be retrieved.",
      reportResult.status === "fulfilled" ? reportResult.value : "Patient reports could not be searched.",
      healthResult.status === "fulfilled" ? healthResult.value : "Patient health records could not be retrieved.",
    ].filter(Boolean).join("\n\n") || undefined;
    // Apply a budget before tool discovery, which can also answer directly.
    const discoveryTokens = 5_000
      + toolHistory.reduce((total, message) => total + Math.ceil(message.content.length / 4), 0)
      + Math.ceil((discoveryPatientContext?.length ?? 0) / 4);
    if (discoveryTokens > 50_000) {
      return res.status(400).json({
        message: "Message exceeds token limit. Please start a new conversation.",
        totalTokens: discoveryTokens,
      });
    }
    // Tool discovery is text-only; attachments require the multimodal response.
    if (!continuePendingSchedule && validatedAttachments.length === 0) {
      try {
        discovery = await discoverToolCall(toolHistory, temporalContext, discoveryPatientContext);
      } catch (error) {
        logger.warn("Native tool discovery failed; continuing with chat", {
          userId: req.user.userId,
          conversationId,
          errorName: error instanceof Error ? error.name : "unknown",
          message: error instanceof Error ? error.message : "unknown",
        });
      }
    }
    const discoveredTool = discovery && "tool" in discovery ? discovery : null;
    const directToolResponse = discovery && "text" in discovery ? discovery : null;
    const toolName = continuePendingSchedule
      ? "createMedicineSchedule"
      : discoveredTool?.tool.name ?? "none";
    const routingSource = continuePendingSchedule
      ? "active_workflow" as const
      : discoveredTool
      ? "native_function_call" as const
      : "none" as const;
    const scheduleRequest = toolName === "createMedicineSchedule"
      ? (pendingScheduleRequest ?? content)
      : null;

    logger.info("Agent tool routing decided", {
      userId: req.user.userId,
      conversationId,
      toolName,
      routingSource,
      provider: discovery?.provider,
    });
    await recordToolRoutingAudit(req.user.userId, conversationId, toolName, routingSource);

    const userMessage =
      draftUserMessage ??
      (await prisma.message.create({
        data: {
          conversationId,
          content,
          role: "user",
          userId: req.user.userId,
          emergencyDetected: false,
        },
      }));

    if (!draftUserMessage) {
      await bindAttachmentsToMessage(attachmentIds, userMessage.id);
    }

    // AUTO selection may return a normal health answer or a clarification.
    // That is a successful model outcome, not proof that the request is out
    // of scope, and reusing it avoids a second inference for non-tool turns.
    const reportContextForAnswer = validatedAttachments.length === 0 && reportResult.status === "fulfilled"
      ? reportResult.value
      : undefined;

    if (!discoveredTool && directToolResponse) {
      const answer = reportContextForAnswer
        ? validateReportCitations(directToolResponse.text, reportContextForAnswer)
        : directToolResponse.text;
      const assistantMessage = await prisma.message.create({
        data: {
          conversationId,
          content: answer,
          role: "assistant",
          userId: req.user.userId,
          emergencyDetected: false,
        },
      });
      openEventStream(res);
      sendEvent(res, "start", { provider: directToolResponse.provider });
      sendEvent(res, "delta", { text: answer });
      sendEvent(res, "done", {
        conversationId,
        messageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        type: "normal",
      });
      return res.end();
    }

    if (toolName === "getMedicineSchedules") {
      const schedules = await listMedicineSchedules(req.user.userId);
      const reply = schedules.length === 0
        ? "You do not have any active medicine reminder schedules."
        : schedules.map((schedule) => {
          const medicine = [schedule.medication.name, schedule.medication.strength, schedule.medication.form]
            .filter(Boolean)
            .join(" ");
          const start = schedule.startsOn.toISOString().slice(0, 10);
          const end = schedule.endsOn ? `, ending ${schedule.endsOn.toISOString().slice(0, 10)}` : "";
          return `- ${medicine}: ${schedule.times.join(", ")} (${schedule.timezone}), starting ${start}${end}.`;
        }).join("\n");
      const assistantMessage = await prisma.message.create({
        data: { conversationId, content: reply, role: "assistant", userId: req.user.userId, emergencyDetected: false },
      });
      openEventStream(res);
      sendEvent(res, "start", { provider: "medicine-schedule-tool" });
      sendEvent(res, "delta", { text: reply });
      sendEvent(res, "done", { conversationId, messageId: userMessage.id, assistantMessageId: assistantMessage.id, type: "normal" });
      return res.end();
    }

    if (toolName === "cancelMedicationScheduleDraft") {
      const cancelled = await prisma.agentRun.updateMany({
        where: {
          userId: req.user.userId,
          conversationId,
          intent: "draft_medication_schedule",
          status: "BLOCKED",
          expiresAt: { gt: new Date() },
        },
        data: { status: "CANCELLED", completedAt: new Date() },
      });
      const reply = cancelled.count
        ? "I cancelled the unfinished medication reminder setup."
        : "There is no unfinished medication reminder setup to cancel.";
      const assistantMessage = await prisma.message.create({
        data: { conversationId, content: reply, role: "assistant", userId: req.user.userId, emergencyDetected: false },
      });
      openEventStream(res);
      sendEvent(res, "start", { provider: "medicine-schedule-tool" });
      sendEvent(res, "delta", { text: reply });
      sendEvent(res, "done", { conversationId, messageId: userMessage.id, assistantMessageId: assistantMessage.id, type: "normal" });
      return res.end();
    }

    if (toolName === "updateMedicineSchedule" || toolName === "deleteMedicineSchedule") {
      let reply: string;
      let action: { id: string; expiresAt: Date } | undefined;
      let confirmationToken: string | undefined;
      try {
        const drafted = await draftMedicineScheduleMutation(
          req.user.userId,
          toolName,
          discoveredTool?.arguments ?? {},
          conversationId,
          temporalContext,
        );
        action = drafted.action;
        confirmationToken = drafted.confirmationToken;
        reply = `I prepared this medicine reminder ${toolName === "deleteMedicineSchedule" ? "deletion" : "update"}. Please review and confirm it.`;
      } catch (error) {
        reply = error instanceof MedicineScheduleMutationError || error instanceof MedicationError
          ? error.message
          : "I could not prepare that medicine reminder change right now.";
      }
      const assistantMessage = await prisma.message.create({
        data: { conversationId, content: reply, role: "assistant", userId: req.user.userId, emergencyDetected: false },
      });
      openEventStream(res);
      sendEvent(res, "start", { provider: "medicine-schedule-tool" });
      sendEvent(res, "delta", { text: reply });
      if (action && confirmationToken) {
        sendEvent(res, "medicine_schedule_mutation_proposal", { action, confirmationToken, operation: toolName });
      }
      sendEvent(res, "done", { conversationId, messageId: userMessage.id, assistantMessageId: assistantMessage.id, type: "normal" });
      return res.end();
    }

    if (scheduleRequest) {
      // Schedule creation is a side effect, so this branch can only draft a
      // proposal. The client receives a confirmation control that calls the
      // existing confirmation endpoint before any schedule is written.
      let reply: string;
      let proposal: Awaited<ReturnType<typeof draftMedicationScheduleFromRequest>> | undefined;
      try {
        proposal = await draftMedicationScheduleFromRequest(
          req.user.userId,
          scheduleRequest,
          { conversationId, temporalContext },
        );
        reply = scheduleAgentReply(proposal);
      } catch (error) {
        if (error instanceof AgentActionError || error instanceof MedicationError) {
          reply = error.message;
        } else {
          logger.error("Medication schedule draft failed", {
            conversationId,
            userId: req.user.userId,
            message: error instanceof Error ? error.message : "unknown",
          });
          reply = "I could not prepare a medication schedule right now. Please try again shortly.";
        }
      }

      const assistantMessage = await prisma.message.create({
        data: {
          conversationId,
          content: reply,
          role: "assistant",
          userId: req.user.userId,
          emergencyDetected: false,
        },
      });

      openEventStream(res);
      sendEvent(res, "start", { provider: "medication-schedule-agent" });
      sendEvent(res, "delta", { text: reply });
      if (proposal?.kind === "proposal") {
        sendEvent(res, "medication_schedule_proposal", {
          action: proposal.action,
          draft: proposal.draft,
          confirmationToken: proposal.confirmationToken,
        });
      }
      sendEvent(res, "done", {
        conversationId,
        messageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        type: "normal",
      });
      return res.end();
    }

    const previousMessages = await prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "desc" },
      take: 24,
    });

    const conversationUpdate: { status?: string; title?: string } = {};

    if (conversation.status === "emergency") {
      conversationUpdate.status = "ongoing";
    }

    if (previousMessages.length === 1) {
      conversationUpdate.title =
        content.length > 60 ? `${content.slice(0, 60).trim()}…` : content.trim();
    }

    await prisma.conversation.update({
      where: { id: conversationId },
      data: conversationUpdate,
    });

    const messagesForClaude: AIMessage[] = previousMessages
      .reverse()
      .map((msg) => ({
        role: msg.role,
        content: msg.content,
      }));

    // Only attachments explicitly attached to *this* message are sent —
    // history is never re-sent with old attachments included.
    const aiAttachments: AIAttachmentContent[] = await Promise.all(
      validatedAttachments.map(async (attachment) => {
        if (isDocumentAttachment(attachment)) {
          const text = await extractPdfText(attachment);
          return {
            type: "text" as const,
            label: "attached document",
            text,
          };
        }
        return { type: "image" as const, url: await getAiImageSource(attachment) };
      }),
    );

    // Retrieval failure must never make the model invent memory or prevent a
    // patient from receiving ordinary educational guidance. The agent simply
    // runs without long-term context for this turn.
    const verifiedPatientContext = discoveryPatientContext;

    // Include instructions, output allowance and document text in the estimate.
    // Image usage varies by provider, so reserve a conservative allowance.
    const estimatedTokens = 5_000
      + messagesForClaude.reduce((total, message) => total + Math.ceil(message.content.length / 4), 0)
      + Math.ceil((verifiedPatientContext?.length ?? 0) / 4)
      + aiAttachments.reduce((total, attachment) => total + (
        attachment.type === "text" ? Math.ceil(attachment.text.length / 4) : 4_000
      ), 0);
    if (estimatedTokens > 50_000) {
      return res.status(400).json({
        message: "The conversation and attachments are too large. Please start a new conversation or use a smaller document.",
        totalTokens: estimatedTokens,
      });
    }

    // The browser can close mid-answer; when it does the provider call is
    // aborted rather than left generating tokens nobody will read.
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    // Split the handler into "before the AI call" (attachments, history, DB)
    // / "the stream" / "persist", so a slow reply can be attributed to the
    // right stage.
    const aiStartedAt = Date.now();
    let finalText = "";
    let completed: Extract<AIStreamEvent, { type: "done" }> | null = null;

    openEventStream(res);

    try {
      for await (const event of streamResponse(
        messagesForClaude,
        aiAttachments,
        abortController.signal,
        verifiedPatientContext,
        temporalContext,
      )) {
        if (event.type === "start") {
          sendEvent(res, "start", { provider: event.provider });
        } else if (event.type === "delta") {
          if (!reportContextForAnswer) sendEvent(res, "delta", { text: event.text });
        } else {
          // Assembled in memory across the whole stream — nothing is written
          // to the database until the provider has finished.
          finalText = reportContextForAnswer
            ? validateReportCitations(event.text, reportContextForAnswer)
            : event.text;
          if (reportContextForAnswer) sendEvent(res, "delta", { text: finalText });
          completed = event;
        }
      }
    } catch (error) {
      // Only a code and a vetted sentence cross the wire: never the provider
      // message, the prompt, a URL or a stack.
      if (error instanceof AIStreamInterruptedError) {
        logger.error("AI stream interrupted after visible output", {
          conversationId,
          userId: req.user.userId,
          provider: error.provider,
          originalMessage: error.originalMessage,
        });
        sendEvent(res, "error", {
          code: "AI_INTERRUPTED",
          message: error.userMessage,
        });
        return res.end();
      }

      if (error instanceof AIServiceError) {
        logger.error("AI service unavailable", {
          originalMessage: error.originalMessage,
          conversationId,
          userId: req.user.userId,
        });
        sendEvent(res, "error", {
          code: "AI_UNAVAILABLE",
          message: error.userMessage,
        });
        return res.end();
      }

      throw error;
    }

    const aiMs = Date.now() - aiStartedAt;

    if (!completed) {
      // The client disconnected. A half-finished answer is not part of the
      // record, so nothing is persisted.
      logger.info("Message stream ended without completing", {
        conversationId,
        userId: req.user.userId,
        aiMs,
      });
      return res.end();
    }

    // No blanket disclaimer is appended: the composer carries a permanent one
    // and the system prompt decides per answer whether a referral is
    // warranted, so a simple educational question is not buried under a
    // warning block.
    const persistStartedAt = Date.now();
    const assistantMessage = await prisma.message.create({
      data: {
        conversationId,
        content: finalText,
        role: "assistant",
        userId: req.user.userId,
        emergencyDetected: false,
      },
    });
    const persistMs = Date.now() - persistStartedAt;

    logger.info("Message handled", {
      conversationId,
      provider: completed.provider,
      model: completed.model,
      beforeAiMs: aiStartedAt - handlerStartedAt,
      aiMs,
      firstChunkMs: completed.firstChunkMs,
      chunks: completed.chunks,
      outputChars: finalText.length,
      retries: completed.retries,
      persistMs,
      totalMs: Date.now() - handlerStartedAt,
      attachmentCount: aiAttachments.length,
    });

    sendEvent(res, "done", {
      conversationId,
      messageId: userMessage.id,
      assistantMessageId: assistantMessage.id,
      type: "normal",
    });
    return res.end();
  } catch (error: any) {
    // Past the point where the SSE headers went out there is no status code
    // left to send, so failures finish the stream instead.
    if (res.headersSent) {
      logger.error("Message stream failed after headers were sent", {
        conversationId,
        userId: req.user.userId,
        message: error?.message,
      });
      sendEvent(res, "error", {
        code: "AI_UNAVAILABLE",
        message:
          "Something went wrong while answering. Please try again shortly.",
      });
      return res.end();
    }

    if (error instanceof AttachmentError) {
      logger.warn("Attachment processing failed for message", {
        conversationId,
        userId: req.user.userId,
        message: error.message,
      });
      return res.status(error.status).json({ message: error.message });
    }

    if (error instanceof AIServiceError) {
      logger.error("AI service unavailable", {
        originalMessage: error.originalMessage,
        conversationId,
        userId: req.user.userId,
      });

      return res.status(error.status).json({ message: error.userMessage });
    }

    logger.error("AI error", {
      message: error.message,
      stack: error.stack,
      conversationId,
      userId: req.user.userId,
    });

    return res.status(500).json({
      message: "Failed to generate response",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

const HISTORY_PAGE_SIZE = 30;
const HISTORY_PAGE_SIZE_MAX = 100;

export const getHistoryController = async (
  req: Express.Request<{ chatid: string }>,
  res: Express.Response,
) => {
  const conversationId = req.params.chatid;
  const before = req.query.before as string | undefined;
  const rawLimit = Number(req.query.limit);
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, HISTORY_PAGE_SIZE_MAX)
      : HISTORY_PAGE_SIZE;

  logger.info("Fetching chat history", {
    userId: req.user.userId,
    conversationId,
    before,
    limit,
  });

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { userId: true },
  });

  if (!conversation) {
    logger.warn("History fetch failed - not found", { conversationId });
    return res.status(404).json({ message: "Conversation not found" });
  }

  if (conversation.userId !== req.user.userId) {
    return res.status(403).json({ message: "Not allowed" });
  }

  if (before) {
    const cursorMessage = await prisma.message.findFirst({
      where: { id: before, conversationId },
      select: { id: true },
    });

    if (!cursorMessage) {
      return res.status(400).json({ message: "Invalid pagination cursor" });
    }
  }

  const messages = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    ...(before ? { cursor: { id: before }, skip: 1 } : {}),
    select: {
      id: true,
      content: true,
      role: true,
      emergencyDetected: true,
      createdAt: true,
    },
  });

  const hasMore = messages.length > limit;
  const page = messages.slice(0, limit).reverse();

  return res.json({
    conversationId,
    messages: page,
    hasMore,
    nextCursor: hasMore ? page[0].id : null,
  });
};
