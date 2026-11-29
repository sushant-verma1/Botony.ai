import { useState } from "react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Textarea } from "../ui/textarea";

export default function ShareReview({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(text);
  const [sharing, setSharing] = useState(false);
  const share = async () => {
    setSharing(true);
    try {
      if (navigator.share) {
        await navigator.share({ text: draft.trim() });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(draft.trim());
        toast.success("Copied. You can paste it into a message to your doctor.");
      } else {
        toast.error("Sharing is unavailable. Select and copy the text above.");
        return;
      }
      setOpen(false);
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) toast.error("Could not share. Please try again or copy the text.");
    } finally { setSharing(false); }
  };
  return <>
    <Button type="button" variant="outline" className="mt-4 min-h-11" onClick={() => { setDraft(text); setOpen(true); }}>Review for sharing</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="gap-4 p-5 sm:max-w-2xl">
        <DialogHeader><DialogTitle>Review before sharing</DialogTitle><DialogDescription>Check and edit this text. Remove anything you do not want to share, and correct any mistakes.</DialogDescription></DialogHeader>
        <label htmlFor="share-review-text" className="text-sm font-medium">Text for your doctor</label>
        <Textarea id="share-review-text" value={draft} onChange={(event) => setDraft(event.target.value)} rows={8} className="min-h-32" />
        <DialogFooter className="-mx-5 -mb-5 p-4">
          <Button variant="ghost" className="min-h-11" onClick={() => setOpen(false)} disabled={sharing}>Cancel</Button>
          <Button className="min-h-11" onClick={() => void share()} disabled={!draft.trim() || sharing}>{sharing ? "Opening share..." : "Share reviewed text"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
