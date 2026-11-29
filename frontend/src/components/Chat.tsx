import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { HeartPulse, MessageCircle, Pill, Users } from "lucide-react";
import { animate, spring } from "animejs";
import { toast } from "sonner";
import axios from "axios";
import { useAuth } from "../context/AuthContext";
import { chatAPI } from "../services/api/chatApi";
import { agentAPI } from "../services/api/agentApi";
import { reminderAPI } from "../services/api/reminderApi";
import { clearNativeReminders, syncNativeReminders } from "../services/nativeReminders";
import { authSession } from "../services/api/api";
import { registerServiceWorker } from "../services/browserPush";
import { reportAPI, type MedicalReport } from "../services/api/reportApi";
import {
  attachmentAPI,
  mimeToKind,
  MAX_IMAGE_BYTES,
  MAX_PDF_BYTES,
} from "../services/api/attachmentApi";
import type {
  ChatMessage,
  ConversationSummary,
  MedicationScheduleProposal,
  MedicineScheduleMutationProposal,
} from "../types/chat";
import MessageBubble from "./MessageBubble";
import Mark from "./Mark";
import Spinner from "./Spinner";
import ConversationSidebar from "./ConversationSidebar";
import ConfirmDialog from "./ConfirmDialog";
import ChatComposer from "./chat/ChatComposer";
import CareHome from "./chat/CareHome";
import type { PendingAttachment } from "./chat/ChatComposer";
import ChatTopBar from "./chat/ChatTopBar";
import MedicationScheduleDialog from "./chat/MedicationScheduleDialog";
import MedicationManagerDialog from "./chat/MedicationManagerDialog";
import HealthTrackerDialog from "./chat/HealthTrackerDialog";
import CareCircleDialog from "./chat/CareCircleDialog";
import {
  ProfileDialog,
  SafetyDialog,
  SettingsDialog,
} from "./chat/AccountDialogs";
import { useChatPrefs } from "./chat/prefs";
import { SidebarInset, SidebarProvider } from "./ui/sidebar";
import "./chat/chat.css";

/** Mirrors createMessageSchema's bound, so the field stops where the API
 *  would have refused. */
const MAX_MESSAGE_LENGTH = 3000;

/** Openings that show the range rather than sell it: one to watch, one to
 *  book, one to decide about. The three cases the landing page names. */
const OPENERS = [
  "I've had a headache for three days",
  "My throat hurts and I've been running a fever",
  "I'm not sure whether this rash needs a doctor",
];

export default function Chat() {
  const [section, setSection] = useState<"chat" | "medicines" | "tracker" | "care">("chat");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [loggingOut, setLoggingOut] = useState<boolean>(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState<boolean>(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  // A "New conversation" click that hasn't been sent yet. Nothing is
  // persisted until the first message goes out — see startNewChat/handleSend.
  const [draftId, setDraftId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>(
    [],
  );
  const [switchingChat, setSwitchingChat] = useState<boolean>(false);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState<boolean>(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  // Which of the account errands is open, if any. One at a time — they are
  // alternatives, not a stack.
  const [openDialog, setOpenDialog] = useState<
    "profile" | "settings" | "safety" | null
  >(null);
  const [showMedicationSchedule, setShowMedicationSchedule] = useState(false);
  const [showMedicationManager, setShowMedicationManager] = useState(false);
  const [showHealthTracker, setShowHealthTracker] = useState(false);
  const [showCareCircle, setShowCareCircle] = useState(false);
  // Set once the answer starts arriving: the waiting mark gives way to the
  // turn that is filling in.
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [confirmingScheduleActionId, setConfirmingScheduleActionId] = useState<string | null>(null);
  // The id of the message that should play the send-rise animation — only
  // ever the one the user just sent, never anything loaded from history.
  const [justSentId, setJustSentId] = useState<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const phoneReminderSyncEnabledRef = useRef(true);
  // Unread reminders stay in the inbox until the patient acts on them. This
  // set prevents the polling loop from stacking duplicate toasts during one
  // open session without marking a reminder read behind the patient's back.
  const shownReminderNotificationsRef = useRef(new Set<string>());
  const pressedNavigationRef = useRef<HTMLButtonElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const isPrependingRef = useRef<boolean>(false);
  const prependAdjustRef = useRef<{
    prevScrollHeight: number;
    prevScrollTop: number;
  } | null>(null);
  // Whether the transcript was scrolled near its bottom before this render —
  // sending always pulls it down, but a reply streaming in should not yank
  // the view away from someone reading earlier messages.
  const atBottomRef = useRef<boolean>(true);
  const [prefs, setPrefs] = useChatPrefs();
  const { user, logout, loading: authLoading, isLoggedIn } = useAuth();
  const navigate = useNavigate();

  const fetchConversations = async (): Promise<ConversationSummary[]> => {
    try {
      const { data } = await chatAPI.getConversations();
      setConversations(data.conversations);
      return data.conversations;
    } catch {
      toast.error("Could not load conversations");
      return [];
    }
  };

  const loadConversation = async (id: string) => {
    setSwitchingChat(true);
    // Leaving a draft behind means leaving it unsent — there is nothing
    // saved to come back to.
    setDraftId(null);
    try {
      const { data } = await chatAPI.getHistory(id);
      setMessages(data.messages);
      setConversationId(id);
      setHasMore(data.hasMore);
      setNextCursor(data.nextCursor);
    } catch {
      toast.error("Could not load conversation");
    } finally {
      setSwitchingChat(false);
    }
  };

  const loadOlderMessages = async () => {
    if (!conversationId || !hasMore || loadingOlder || !nextCursor) return;

    setLoadingOlder(true);
    const container = messagesContainerRef.current;

    try {
      const { data } = await chatAPI.getHistory(conversationId, {
        before: nextCursor,
      });

      if (container) {
        isPrependingRef.current = true;
        prependAdjustRef.current = {
          prevScrollHeight: container.scrollHeight,
          prevScrollTop: container.scrollTop,
        };
      }

      setMessages((prev) => [...data.messages, ...prev]);
      setHasMore(data.hasMore);
      setNextCursor(data.nextCursor);
    } catch {
      toast.error("Could not load earlier messages");
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleMessagesScroll = () => {
    const container = messagesContainerRef.current;
    if (!container) return;

    if (container.scrollTop < 100 && hasMore && !loadingOlder) {
      loadOlderMessages();
    }

    atBottomRef.current =
      container.scrollHeight - container.scrollTop - container.clientHeight <
      120;
  };

  // Nothing is created in the database here — just a local draft. The
  // Conversation row is only written once a message is actually sent (see
  // handleSend), keyed by this id so a retried send can't create two.
  const startNewChat = () => {
    setConversationId(null);
    setDraftId(crypto.randomUUID());
    setMessages([]);
    setAttachments([]);
    setHasMore(false);
    setNextCursor(null);
  };

  const handleSelectConversation = (id: string) => {
    if (id === conversationId) return;
    loadConversation(id);
  };

  const handleRenameConversation = async (id: string, title: string) => {
    try {
      await chatAPI.renameConversation(id, title);
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, title } : c)),
      );
    } catch {
      toast.error("Could not rename conversation");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetId) return;

    const idToDelete = deleteTargetId;
    setIsDeleting(true);

    try {
      await chatAPI.deleteConversation(idToDelete);
      setDeleteTargetId(null);

      const list = await fetchConversations();

      if (idToDelete === conversationId) {
        if (list.length > 0) {
          await loadConversation(list[0].id);
        } else {
          startNewChat();
        }
      }
    } catch {
      toast.error("Could not delete conversation");
    } finally {
      setIsDeleting(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    if (!isLoggedIn) return;

    const init = async () => {
      const list = await fetchConversations();
      if (list.length > 0) {
        await loadConversation(list[0].id);
      } else {
        startNewChat();
      }
    };

    init();
  }, [authLoading, isLoggedIn]);

  useEffect(() => {
    if (!isLoggedIn) return;
    let cancelled = false;

    const showReminder = (notification: {
      id: string;
      type: "MEDICATION_REMINDER" | "CAREGIVER_MEDICATION_REMINDER" | "REFILL_ALERT";
      title: string;
      body: string;
      reminderJobId: string | null;
    }) => {
      toast.custom((toastId) => {
        const act = async (status: "TAKEN" | "SKIPPED") => {
          if (!notification.reminderJobId) return;
          try {
            await reminderAPI.logDose(notification.reminderJobId, status);
            toast.dismiss(toastId);
          } catch {
            toast.error("Could not record this dose");
          }
        };

        return (
          <div className="flex min-w-72 flex-col gap-2 rounded-2xl border border-border bg-background p-4 text-foreground shadow-lg">
            <p className="font-medium">{notification.title}</p>
            <p className="text-sm text-muted-foreground">{notification.body}</p>
            <div className="flex gap-2 pt-1 text-sm">
              {notification.type === "MEDICATION_REMINDER" && notification.reminderJobId && <>
              <button
                type="button"
                className="rounded-md bg-foreground px-2.5 py-1 text-background"
                onClick={() => void act("TAKEN")}
              >
                Taken
              </button>
              <button
                type="button"
                className="rounded-md border border-border px-2.5 py-1"
                onClick={() => void act("SKIPPED")}
              >
                Skipped
              </button>
              </>}
              <button
                type="button"
                className="px-1 text-muted-foreground"
                onClick={async () => {
                  try {
                    await reminderAPI.markNotificationRead(notification.id);
                    toast.dismiss(toastId);
                  } catch {
                    toast.error("Could not dismiss reminder");
                  }
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        );
      }, { id: notification.id, duration: Infinity });
    };

    const handleNotification = (notification: {
      id: string;
      type: "MEDICATION_REMINDER" | "CAREGIVER_MEDICATION_REMINDER" | "REFILL_ALERT";
      title: string;
      body: string;
      reminderJobId: string | null;
    }) => {
      if (shownReminderNotificationsRef.current.has(notification.id)) return;
      shownReminderNotificationsRef.current.add(notification.id);
      showReminder(notification);
    };

    const loadUnreadOnce = async () => {
      try {
        const { data } = await reminderAPI.getUnreadNotifications();
        if (cancelled) return;
        for (const notification of data.notifications) handleNotification(notification);
      } catch {
        // SSE reconnects below; a missed catch-up response is non-fatal.
      }
    };

    let pollingTimer: number | undefined;
    const connect = async () => {
      try {
        const response = await authSession.fetch("/notifications/stream", { headers: { Accept: "text/event-stream" } });
        if (response.status === 501) {
          if (!cancelled) pollingTimer = window.setInterval(() => void loadUnreadOnce(), 60_000);
          return;
        }
        if (!response.ok || !response.body) throw new Error("Notification stream unavailable");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const event = /^event: (.+)$/m.exec(frame)?.[1];
            const data = /^data: (.+)$/m.exec(frame)?.[1];
            if (event !== "notification" || !data) continue;
            try { handleNotification(JSON.parse(data)); } catch { /* ignore malformed frame */ }
          }
        }
      } catch {
        // The next connection attempt is silent; chat remains usable offline.
      }
      if (!cancelled) window.setTimeout(() => void connect(), 3_000);
    };

    void loadUnreadOnce();
    void registerServiceWorker();
    void connect();
    return () => {
      cancelled = true;
      if (pollingTimer !== undefined) window.clearInterval(pollingTimer);
    };
  }, [isLoggedIn]);

  useEffect(() => {
    if (!isLoggedIn) return;
    phoneReminderSyncEnabledRef.current = true;
    const sync = () => {
      if (!phoneReminderSyncEnabledRef.current) return;
      void syncNativeReminders().catch(() => {
        toast.error("Could not update phone reminders. Open Botony again to retry.");
      });
    };
    sync();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [isLoggedIn]);

  const updatePhoneReminders = (requestPermission = false) => {
    if (!phoneReminderSyncEnabledRef.current) return;
    void syncNativeReminders(requestPermission).then((result) => {
      if (result === "denied" && requestPermission) {
        toast.error("Allow notifications to receive reminders on this phone.");
      } else if (result === "inexact") {
        toast.error("Phone reminders may arrive late. Check Android alarm settings.");
      } else if (result === "synced" && requestPermission) {
        toast("Phone reminders cover up to 7 days. Open Botony regularly to refresh them.");
      }
    }).catch(() => {
      toast.error("The schedule was saved, but phone reminders could not be updated.");
    });
  };

  // Leaving the page stops the answer being generated server-side too.
  useEffect(() => {
    return () => streamAbortRef.current?.abort();
  }, []);

  useLayoutEffect(() => {
    const container = messagesContainerRef.current;
    const adjust = prependAdjustRef.current;

    if (container && adjust) {
      container.scrollTop =
        container.scrollHeight - adjust.prevScrollHeight + adjust.prevScrollTop;
      prependAdjustRef.current = null;
    }
  }, [messages]);

  useEffect(() => {
    if (isPrependingRef.current) {
      isPrependingRef.current = false;
      return;
    }
    // Sending sets atBottomRef before appending, so a sent message always
    // scrolls into view; a streaming delta only does if the reader was
    // already down here, so scrolling up to reread history stays put.
    if (!atBottomRef.current) return;
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleFilesPicked = async (files: File[]) => {
    for (const file of files) {
      const kind = mimeToKind(file.type);
      if (!kind) {
        toast.error(`${file.name}: unsupported file type`);
        continue;
      }
      const maxBytes = kind === "IMAGE" ? MAX_IMAGE_BYTES : MAX_PDF_BYTES;
      if (file.size > maxBytes) {
        toast.error(`${file.name}: file is too large`);
        continue;
      }

      const placeholderId = crypto.randomUUID();
      setAttachments((prev) => [
        ...prev,
        {
          attachmentId: placeholderId,
          name: file.name,
          kind,
          status: "uploading",
        },
      ]);

      try {
        let uploadedId: string;
        if (kind === "IMAGE") {
          const { data } = await attachmentAPI.uploadPhoto(file);
          uploadedId = data.id;
        } else {
          const { data } = await attachmentAPI.uploadDocument(file);
          uploadedId = data.id;
        }

        setAttachments((prev) =>
          prev.map((a) =>
            a.attachmentId === placeholderId
              ? { ...a, attachmentId: uploadedId, status: "ready" }
              : a,
          ),
        );
      } catch (err) {
        const message = axios.isAxiosError(err)
          ? err.response?.data?.message || "Upload failed"
          : "Upload failed";
        setAttachments((prev) =>
          prev.map((a) =>
            a.attachmentId === placeholderId
              ? { ...a, status: "error", error: message }
              : a,
          ),
        );
        toast.error(`${file.name}: ${message}`);
      }
    }
  };

  const handleRemoveAttachment = async (attachmentId: string) => {
    setAttachments((prev) => prev.filter((a) => a.attachmentId !== attachmentId));
    try {
      await attachmentAPI.remove(attachmentId);
    } catch {
      // Best-effort cleanup; the row is orphaned but never bound to a
      // message, so it carries no information and is swept later.
    }
  };

  const reportMessage = (report: MedicalReport): string => {
    const lines = [report.explanation ?? "The report could not be explained."];
    if (report.observations.length > 0) {
      lines.push(
        "\nResults extracted from the report:",
        ...report.observations.map((observation) => {
          const unit = observation.unit ? ` ${observation.unit}` : "";
          const range = observation.referenceRange
            ? ` (report range: ${observation.referenceRange})`
            : "";
          return `• ${observation.name}: ${observation.value}${unit}${range} · ${observation.flag.toLowerCase()}${observation.sourcePage !== null ? ` · page ${observation.sourcePage}` : ""}`;
        }),
      );
    }
    if (report.questions?.length) {
      lines.push("\nQuestions for your clinician:", ...report.questions.map((q) => `• ${q}`));
    }
    if (report.uncertainties?.length) {
      lines.push("\nUncertainties:", ...report.uncertainties.map((item) => `• ${item}`));
    }
    return lines.join("\n");
  };

  const handleAnalyzeReport = async (attachmentId: string) => {
    try {
      const { data } = await reportAPI.analyze(attachmentId);
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: reportMessage(data.report),
          emergencyDetected: false,
          createdAt: new Date().toISOString(),
        },
      ]);
      toast.success("Report explanation ready");
    } catch (error) {
      const message = axios.isAxiosError(error)
        ? error.response?.data?.message || "Could not read this report"
        : "Could not read this report";
      toast.error(message);
    }
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || (!conversationId && !draftId)) return;

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed,
      emergencyDetected: false,
      createdAt: new Date().toISOString(),
    };

    const attachmentIds = attachments
      .filter((a) => a.status === "ready")
      .map((a) => a.attachmentId);

    // The answer arrives as deltas, so it is accumulated here and the
    // placeholder turn is rewritten as it grows. MessageBubble renders
    // plain text, so a half-received answer can never render as broken
    // markup.
    const placeholderId = crypto.randomUUID();
    let streamed = "";

    const controller = new AbortController();
    streamAbortRef.current = controller;

    // Sending is always "the user just did something" — pull the view down
    // to meet it regardless of where they were reading.
    atBottomRef.current = true;
    setJustSentId(userMessage.id);
    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setLoading(true);

    try {
      const result = await chatAPI.streamMessage(
        conversationId,
        trimmed,
        attachmentIds.length > 0 ? attachmentIds : undefined,
        {
          signal: controller.signal,
          draftId: conversationId ? undefined : (draftId ?? undefined),
          onStart: () => {
            setStreamingId(placeholderId);
            setMessages((prev) => [
              ...prev,
              {
                id: placeholderId,
                role: "assistant",
                content: "",
                emergencyDetected: false,
                createdAt: new Date().toISOString(),
              },
            ]);
          },
          onDelta: (text) => {
            streamed += text;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === placeholderId ? { ...m, content: streamed } : m,
              ),
            );
          },
          onMedicationScheduleProposal: (proposal) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === placeholderId
                  ? { ...m, medicationScheduleProposal: proposal }
                  : m,
              ),
            );
          },
          onMedicineScheduleMutationProposal: (proposal) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === placeholderId
                  ? { ...m, medicineScheduleMutationProposal: proposal }
                  : m,
              ),
            );
          },
        },
      );

      // The placeholder becomes the persisted message: same text, real id.
      setMessages((prev) =>
        prev.map((m) =>
          m.id === placeholderId
            ? {
                ...m,
                id: result.assistantMessageId,
                content: streamed,
                emergencyDetected: result.type === "emergency",
              }
            : m,
        ),
      );
      // The draft becomes a real, persisted conversation the moment its
      // first message succeeds.
      if (!conversationId) {
        setConversationId(result.conversationId);
        setDraftId(null);
      }
      setAttachments([]);
      fetchConversations();
    } catch (err) {
      const message = axios.isAxiosError(err)
        ? err.response?.data?.message || "Failed to send message"
        : err instanceof Error && err.message
          ? err.message
          : "Failed to send message";
      toast.error(message);
      // Nothing was persisted, so the placeholder and the optimistic user
      // message both go, and the text returns to the composer.
      setMessages((prev) =>
        prev.filter((m) => m.id !== placeholderId && m.id !== userMessage.id),
      );
      setInput(trimmed);
    } finally {
      setStreamingId(null);
      streamAbortRef.current = null;
      setLoading(false);
    }
  };

  const handleConfirmMedicationSchedule = async (
    messageId: string,
    proposal: MedicationScheduleProposal,
  ) => {
    setConfirmingScheduleActionId(proposal.action.id);
    try {
      await agentAPI.confirmMedicationSchedule(
        proposal.action.id,
        proposal.confirmationToken,
      );
      setMessages((prev) =>
        prev.map((message) =>
          message.id === messageId
            ? {
                ...message,
                content: "Medication reminder schedule created.",
                medicationScheduleProposal: undefined,
              }
            : message,
        ),
      );
      toast.success("Medication reminder schedule created");
      updatePhoneReminders(true);
    } catch (error) {
      const message = axios.isAxiosError(error)
        ? error.response?.data?.message || "Could not create the schedule"
        : "Could not create the schedule";
      toast.error(message);
    } finally {
      setConfirmingScheduleActionId(null);
    }
  };

  const handleConfirmMedicineScheduleMutation = async (
    messageId: string,
    proposal: MedicineScheduleMutationProposal,
  ) => {
    setConfirmingScheduleActionId(proposal.action.id);
    try {
      await agentAPI.confirmMedicineScheduleMutation(proposal.action.id, proposal.confirmationToken);
      const completed = proposal.operation === "deleteMedicineSchedule"
        ? "Medicine reminder schedule deleted."
        : "Medicine reminder schedule updated.";
      setMessages((prev) => prev.map((message) => message.id === messageId
        ? { ...message, content: completed, medicineScheduleMutationProposal: undefined }
        : message));
      toast.success(completed);
      updatePhoneReminders();
    } catch (error) {
      const message = axios.isAxiosError(error)
        ? error.response?.data?.message || "Could not apply the schedule change"
        : "Could not apply the schedule change";
      toast.error(message);
    } finally {
      setConfirmingScheduleActionId(null);
    }
  };

  const handleLogout = async () => {
    phoneReminderSyncEnabledRef.current = false;
    await clearNativeReminders().catch(() => toast.error("Could not clear phone reminders."));
    setShowLogoutConfirm(false);
    setLoggingOut(true);
    try {
      await logout();
      navigate("/login");
    } finally {
      setLoggingOut(false);
    }
  };

  const animateNavigationPress = (event: React.PointerEvent<HTMLElement>, pressed: boolean) => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const target = (event.target as HTMLElement).closest("button");
    const button = pressed ? target : pressedNavigationRef.current;
    if (!button || !event.currentTarget.contains(button)) return;
    pressedNavigationRef.current = pressed ? button : null;
    animate(button, {
      scale: pressed ? 0.96 : 1,
      ease: spring({ bounce: 0.15, duration: 220 }),
    });
  };
  const activeConversation =
    conversations.find((c) => c.id === conversationId) ?? null;

  return (
    <SidebarProvider
      className="chat h-dvh min-h-dvh overflow-hidden"
      data-text-size={prefs.textSize}
    >
      <ConversationSidebar
        conversations={conversations}
        activeConversationId={conversationId}
        onSelect={handleSelectConversation}
        onNewChat={startNewChat}
        onRequestDelete={setDeleteTargetId}
        onRename={handleRenameConversation}
        creatingChat={false}
        disabled={switchingChat || loading}
        draftConversation={draftId ? { id: draftId } : null}
      />

      <SidebarInset className="min-w-0 overflow-hidden">
        <div className="mobile-chat-view" hidden={section !== "chat"}>
        <ChatTopBar
          name={user?.name}
          email={user?.email}
          conversation={activeConversation}
          onOpenProfile={() => setOpenDialog("profile")}
          onOpenSettings={() => setOpenDialog("settings")}
          onOpenSafety={() => setOpenDialog("safety")}
          onOpenMedicationSchedule={() => setShowMedicationSchedule(true)}
          onOpenMedicationManager={() => setShowMedicationManager(true)}
          onOpenHealthTracker={() => setShowHealthTracker(true)}
          onOpenCareCircle={() => setShowCareCircle(true)}
          onRequestLogout={() => setShowLogoutConfirm(true)}
          loggingOut={loggingOut}
        />

        <div className="flex gap-2 overflow-x-auto border-b border-border px-3 py-2 sm:px-4" aria-label="Quick actions">
          <button type="button" onClick={() => setShowMedicationSchedule(true)} className="min-h-11 shrink-0 rounded-full border border-border px-4 text-sm font-medium active:bg-muted">Medicine reminder</button>
          <button type="button" disabled={!!input.trim() || loading || switchingChat} onClick={() => setInput("Please prepare a short summary of the symptoms I have described for my doctor. Include uncertainties and ask me to review it before I share it.")} className="min-h-11 shrink-0 rounded-full border border-border px-4 text-sm font-medium active:bg-muted disabled:opacity-50">Prepare doctor summary</button>
        </div>

        {/* The transcript and the hem that fades it into the composer. */}
        <div className="relative min-h-0 flex-1">
          <div
            ref={messagesContainerRef}
            onScroll={handleMessagesScroll}
            data-testid="messages-container"
            data-lenis-prevent
            className="h-full overflow-y-auto px-3 py-8 sm:px-6"
          >
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-7">
              {loadingOlder && (
                <div className="flex justify-center py-1">
                  <Spinner className="size-4 text-muted-foreground" />
                </div>
              )}

              {messages.length === 0 && !switchingChat && (
                <EmptyTranscript
                  disabled={loading || switchingChat || (!conversationId && !draftId)}
                  onPick={setInput}
                />
              )}

              {messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  justSent={msg.id === justSentId}
                  onConfirmMedicationSchedule={(proposal) =>
                    void handleConfirmMedicationSchedule(msg.id, proposal)
                  }
                  onConfirmMedicineScheduleMutation={(proposal) =>
                    void handleConfirmMedicineScheduleMutation(msg.id, proposal)
                  }
                  confirmingMedicationSchedule={
                    confirmingScheduleActionId === msg.medicationScheduleProposal?.action.id
                    || confirmingScheduleActionId === msg.medicineScheduleMutationProposal?.action.id
                  }
                />
              ))}

              {loading && !streamingId && (
                <div className="flex gap-3 sm:gap-4">
                  <div className="w-7 shrink-0 pt-[0.6rem]">
                    <Mark className="chat-waiting w-7" />
                  </div>
                  <p className="sr-only" aria-live="polite">
                    Botony is thinking
                  </p>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          </div>

          <div
            className="chat-hem pointer-events-none absolute inset-x-0 bottom-0 h-8"
            aria-hidden="true"
          />
        </div>

        <ChatComposer
          value={input}
          onChange={setInput}
          onSubmit={handleSend}
          onFilesPicked={handleFilesPicked}
          attachments={attachments}
          onRemoveAttachment={handleRemoveAttachment}
          onAnalyzeAttachment={handleAnalyzeReport}
          disabled={loading || switchingChat || (!conversationId && !draftId)}
          sending={loading}
          enterSends={prefs.enterSends}
          maxLength={MAX_MESSAGE_LENGTH}
        />
        </div>
        {section !== "chat" && <CareHome key={section} refreshKey={String(showMedicationManager) + String(showMedicationSchedule) + String(showHealthTracker) + String(showCareCircle)} section={section} onBack={() => setSection("chat")} onManageMedicines={() => setShowMedicationManager(true)} onSchedule={() => setShowMedicationSchedule(true)} onTrack={() => setShowHealthTracker(true)} onCare={() => setShowCareCircle(true)} />}
        <nav className="mobile-care-nav" aria-label="Main navigation" onPointerDown={(event) => animateNavigationPress(event, true)} onPointerUp={(event) => animateNavigationPress(event, false)} onPointerCancel={(event) => animateNavigationPress(event, false)} onPointerLeave={(event) => animateNavigationPress(event, false)}>
          <button type="button" aria-current={section === "chat" ? "page" : undefined} onClick={() => setSection("chat")}>
            <MessageCircle aria-hidden="true" /><span>Chat</span>
          </button>
          <button type="button" aria-current={section === "medicines" ? "page" : undefined} onClick={() => setSection("medicines")}>
            <Pill aria-hidden="true" /><span>Medicines</span>
          </button>
          <button type="button" aria-current={section === "tracker" ? "page" : undefined} onClick={() => setSection("tracker")}>
            <HeartPulse aria-hidden="true" /><span>Tracker</span>
          </button>
          <button type="button" aria-current={section === "care" ? "page" : undefined} onClick={() => setSection("care")}>
            <Users aria-hidden="true" /><span>Care circle</span>
          </button>
        </nav>
      </SidebarInset>

      <ProfileDialog
        open={openDialog === "profile"}
        onOpenChange={(open) => setOpenDialog(open ? "profile" : null)}
      />
      <SettingsDialog
        open={openDialog === "settings"}
        onOpenChange={(open) => setOpenDialog(open ? "settings" : null)}
        prefs={prefs}
        onChange={setPrefs}
      />
      <SafetyDialog
        open={openDialog === "safety"}
        onOpenChange={(open) => setOpenDialog(open ? "safety" : null)}
      />
      <MedicationScheduleDialog
        onScheduleCreated={() => updatePhoneReminders(true)}
        open={showMedicationSchedule}
        onOpenChange={setShowMedicationSchedule}
      />
      <MedicationManagerDialog
        open={showMedicationManager}
        onOpenChange={setShowMedicationManager}
      />
      <HealthTrackerDialog
        open={showHealthTracker}
        onOpenChange={setShowHealthTracker}
      />
      <CareCircleDialog
        open={showCareCircle}
        onOpenChange={setShowCareCircle}
      />

      {showLogoutConfirm && (
        <ConfirmDialog
          title="Log out?"
          message="You'll need to sign in again to continue this conversation."
          confirmLabel="Log out"
          onCancel={() => setShowLogoutConfirm(false)}
          onConfirm={handleLogout}
          loading={loggingOut}
        />
      )}

      {deleteTargetId && (
        <ConfirmDialog
          title="Delete conversation?"
          message="This will permanently delete this conversation and all of its messages."
          confirmLabel="Delete"
          onCancel={() => setDeleteTargetId(null)}
          onConfirm={handleConfirmDelete}
          loading={isDeleting}
        />
      )}
    </SidebarProvider>
  );
}

/** An empty conversation, picking up the landing page's last line. The three
 *  openings are not features — they are the shape of a first message, which
 *  is the thing people actually stall on. */
function EmptyTranscript({
  disabled,
  onPick,
}: {
  disabled: boolean;
  onPick: (text: string) => void;
}) {
  return (
    <div className="chat-turn pt-6 pb-2 sm:pt-12">
      <Mark className="w-8 text-foreground" />
      <h2 className="mt-6 max-w-[18ch] text-[clamp(27px,3.4vw,38px)] leading-[1.16] font-normal tracking-[-0.02em] text-balance">
        Start with how you feel.
      </h2>
      <p className="mt-4 max-w-[52ch] text-[15px] leading-[1.66] text-muted-foreground text-pretty">
        Plain language, the way you would tell a friend or a nurse. Botony
        reads what you write and helps you tell the difference between
        something to watch, something to book, and something to act on now.
      </p>

      <ul className="mt-9 mb-0 list-none p-0">
        {OPENERS.map((opener) => (
          <li key={opener} className="border-b border-border first:border-t">
            <button
              type="button"
              onClick={() => onPick(opener)}
              disabled={disabled}
              className="w-full cursor-pointer py-3.5 text-left text-[15px] tracking-[-0.008em] text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              {opener}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
