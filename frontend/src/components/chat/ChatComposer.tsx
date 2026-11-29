import { useRef, useState } from "react";
import { ArrowUp, Camera, Mic, Paperclip, Plus, X } from "lucide-react";
import { Drawer } from "vaul";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
} from "../../services/api/attachmentApi";
import Spinner from "../Spinner";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

export interface PendingAttachment {
  attachmentId: string;
  name: string;
  kind: "IMAGE" | "DOCUMENT";
  status: "uploading" | "ready" | "error";
  error?: string;
}

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onFilesPicked: (files: File[]) => void;
  attachments: PendingAttachment[];
  onRemoveAttachment: (attachmentId: string) => void;
  onAnalyzeAttachment: (attachmentId: string) => void;
  /** True while a message is in flight, a conversation is loading, or there
   *  is no conversation to post into. */
  disabled: boolean;
  sending: boolean;
  enterSends: boolean;
  maxLength: number;
}

export default function ChatComposer({
  value,
  onChange,
  onSubmit,
  onFilesPicked,
  attachments,
  onRemoveAttachment,
  onAnalyzeAttachment,
  disabled,
  sending,
  enterSends,
  maxLength,
}: ChatComposerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prescriptionInputRef = useRef<HTMLInputElement | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);
  const [showVoiceHelp, setShowVoiceHelp] = useState(false);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);

  const openVoiceInput = () => {
    setShowVoiceHelp(true);
    messageRef.current?.focus();
  };

  const attachmentUnavailable = attachments.some((attachment) => attachment.status !== "ready");
  const canSend = !disabled && !attachmentUnavailable && value.trim().length > 0;

  // Shown only once it is information. A counter that sits at 0/3000 all day
  // is a number, not a warning.
  const remaining = maxLength - value.length;
  const showCount = value.length >= maxLength - 500;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter") return;
    // Mid-composition Enter belongs to the IME, which is picking a candidate.
    if (e.nativeEvent.isComposing) return;

    const modifier = e.ctrlKey || e.metaKey;
    const sends = enterSends ? !e.shiftKey && !modifier : modifier;
    if (!sends) return;

    e.preventDefault();
    if (canSend) onSubmit();
  };

  return (
    <div className="chat-composer-area shrink-0 bg-background px-3 pb-3 sm:px-6 sm:pb-5">
      <div className="mx-auto w-full max-w-3xl">
        {attachments.length > 0 && (
          <ul className="m-0 mb-2 flex list-none flex-wrap gap-2 p-0">
            {attachments.map((a) => (
              <li
                key={a.attachmentId}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${
                  a.status === "error"
                    ? "border-destructive/40 text-destructive"
                    : "border-border text-muted-foreground"
                }`}
              >
                {a.status === "uploading" && <Spinner className="size-3" />}
                <span className="max-w-[22ch] truncate">{a.name}</span>
                {a.status === "error" && <span>Upload failed. Remove and retry.</span>}
                {a.kind === "DOCUMENT" && a.status === "ready" && (
                  <button
                    type="button"
                    onClick={() => onAnalyzeAttachment(a.attachmentId)}
                    className="rounded px-1 font-medium text-foreground hover:underline"
                  >
                    Read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(a.attachmentId)}
                  aria-label={`Remove ${a.name}`}
                  className="-mr-1 rounded-full p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* One control with three parts, which is why the frame takes the
            focus rather than the field inside it. */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) onSubmit();
          }}
          className="chat-composer flex flex-wrap items-end gap-1.5 rounded-[20px] border border-border bg-muted p-2 transition-colors"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ALLOWED_ATTACHMENT_MIME_TYPES.join(",")}
            multiple
            onChange={(e) => {
              onFilesPicked(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
            className="hidden"
          />

          <input
            ref={prescriptionInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              if (files.length > 0) {
                onFilesPicked(files);
                if (!value.trim()) {
                  onChange("Please read the printed prescription in this photo. List only clearly visible medicine names and instructions, and identify anything unclear so I can check it before setting a reminder.");
                }
              }
              event.target.value = "";
            }}
            className="hidden"
            aria-label="Prescription photo"
          />
          <Drawer.Root open={attachmentsOpen} onOpenChange={setAttachmentsOpen}>
            <Drawer.Trigger asChild>
              <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label="Add attachment" className="size-11 rounded-full sm:hidden">
                <Plus aria-hidden="true" />
              </Button>
            </Drawer.Trigger>
            <Drawer.Portal>
              <Drawer.Overlay className="care-drawer-overlay" />
              <Drawer.Content className="care-drawer">
                <div className="care-drawer__handle" aria-hidden="true" />
                <Drawer.Title className="care-drawer__title">Add to your message</Drawer.Title>
                <Drawer.Description className="care-drawer__description">Choose a photo, report, or voice input.</Drawer.Description>
                <button type="button" onClick={() => { setAttachmentsOpen(false); prescriptionInputRef.current?.click(); }}><Camera aria-hidden="true" /> Photograph a prescription</button>
                <button type="button" onClick={() => { setAttachmentsOpen(false); fileInputRef.current?.click(); }}><Paperclip aria-hidden="true" /> Attach a photo or report</button>
                <button type="button" onClick={() => { setAttachmentsOpen(false); openVoiceInput(); }}><Mic aria-hidden="true" /> Speak with Wispr Flow</button>
                <Drawer.Close asChild><button type="button">Close</button></Drawer.Close>
              </Drawer.Content>
            </Drawer.Portal>
          </Drawer.Root>          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => prescriptionInputRef.current?.click()}
            disabled={disabled}
            aria-label="Photograph a prescription"
            className="hidden size-11 shrink-0 rounded-full text-muted-foreground hover:text-foreground sm:inline-flex"
          >
            <Camera aria-hidden="true" />
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled}
            aria-label="Attach a photo or report"
            className="hidden size-11 shrink-0 rounded-full text-muted-foreground hover:text-foreground sm:inline-flex"
          >
            <Paperclip aria-hidden="true" />
          </Button>

          {/* field-sizing-content grows the box with the text; the cap is what
              stops a long paragraph eating the transcript. */}
          <Button type="button" variant="ghost" size="icon" onClick={openVoiceInput}
            disabled={disabled} aria-label="Speak with Wispr Flow" className="hidden size-11 shrink-0 rounded-full sm:inline-flex">
            <Mic aria-hidden="true" />
          </Button>
          <Textarea
            ref={messageRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Describe your symptoms..."
            aria-label="Your message"
            enterKeyHint="send"
            disabled={disabled}
            maxLength={maxLength}
            rows={1}
            className="chat-prose max-h-40 min-h-11 min-w-[8rem] flex-1 resize-none self-center overflow-y-auto rounded-none border-0 bg-transparent py-2 pr-1 pl-0.5 shadow-none focus-visible:ring-0 md:text-[0.975rem]"
          />

          <Button
            type="submit"
            disabled={!canSend}
            aria-label="Send"
            className="size-11 shrink-0 rounded-full"
          >
            {sending ? (
              <Spinner className="size-3.5" />
            ) : (
              <ArrowUp aria-hidden="true" />
            )}
          </Button>
        </form>

        {attachments.some((attachment) => attachment.kind === "DOCUMENT") && (
          <p className="mt-2 text-sm text-muted-foreground">
            PDFs need selectable text to be read. For a scanned page, attach a photo instead.
          </p>
        )}
        {attachments.some((attachment) => attachment.kind === "IMAGE") && (
          <p className="mt-2 text-sm text-muted-foreground">
            Check the medicine details after Botony reads the photo. To set a reminder,
            speak the medicine name and your preferred time. Review the proposal before confirming.
          </p>
        )}
        {showVoiceHelp && (
          <p role="status" className="mt-2 text-sm text-muted-foreground">
            Tap the Wispr Flow Bubble to speak, or use your keyboard microphone. Review the text before sending.{' '}
            <a href="https://docs.wisprflow.ai/articles/2809924024-android-download-installation-guide"
              target="_blank" rel="noreferrer" className="underline">
              Set up Wispr Flow
            </a>
          </p>
        )}
        <div className="mt-2 flex items-baseline justify-between gap-4 px-1">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Educational guidance only. Botony does not diagnose, and is not a
            substitute for a healthcare professional.
          </p>
          {showCount && (
            <p
              className={`chat-figure shrink-0 text-xs ${
                remaining <= 100 ? "text-destructive" : "text-muted-foreground"
              }`}
            >
              {remaining} left
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
