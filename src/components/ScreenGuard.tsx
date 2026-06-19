import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ScreenGuardNative } from "@/plugins/screenGuard";

/**
 * Best-effort anti-screen-capture guard for exam sessions.
 *
 * Browsers cannot truly block OS-level screenshots or external cameras,
 * but we can significantly raise the bar:
 *  - Request fullscreen (exiting blurs the screen)
 *  - Blackout overlay whenever the tab is hidden, window loses focus,
 *    or fullscreen is exited
 *  - Disable text selection, copy, cut, context menu, drag
 *  - Trap PrintScreen / Ctrl+P / Ctrl+S / Ctrl+C and clear clipboard
 *  - CSS hint to disable screenshots on supported platforms
 *  - Report violation count via onViolation callback
 */
export default function ScreenGuard({
  active,
  onViolation,
}: {
  active: boolean;
  onViolation?: (count: number, reason: string) => void;
}) {
  const [blocked, setBlocked] = useState(false);
  const [reason, setReason] = useState<string>("");

  useEffect(() => {
    if (!active) return;
    let violations = 0;

    // Native: FLAG_SECURE on Android, screenshot blur on iOS
    ScreenGuardNative.enable();


    const trigger = (why: string) => {
      violations += 1;
      setReason(why);
      setBlocked(true);
      onViolation?.(violations, why);
    };

    const onVisibility = () => {
      if (document.hidden) trigger("Tab switched or minimized");
      else setBlocked(false);
    };
    const onBlur = () => trigger("Window lost focus");
    const onFocus = () => setBlocked(false);
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) trigger("Exited fullscreen");
    };

    const block = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      return false;
    };

    const onKey = (e: KeyboardEvent) => {
      // PrintScreen, Ctrl/Cmd + P/S/C/X/U, F12
      const key = e.key;
      const mod = e.ctrlKey || e.metaKey;
      if (
        key === "PrintScreen" ||
        key === "F12" ||
        (mod && ["p", "s", "c", "x", "u", "a"].includes(key.toLowerCase())) ||
        (mod && e.shiftKey && ["i", "j", "c"].includes(key.toLowerCase()))
      ) {
        e.preventDefault();
        navigator.clipboard?.writeText("").catch(() => {});
        trigger(`Blocked shortcut: ${key}`);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "PrintScreen") {
        navigator.clipboard?.writeText("").catch(() => {});
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("contextmenu", block);
    document.addEventListener("copy", block);
    document.addEventListener("cut", block);
    document.addEventListener("dragstart", block);
    document.addEventListener("selectstart", block);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("keyup", onKeyUp, true);

    // Add CSS hint
    const prev = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    document.body.classList.add("exam-no-capture");

    // Try fullscreen
    document.documentElement.requestFullscreen?.().catch(() => {
      toast.message("Tip: enable fullscreen to protect your exam.");
    });

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("contextmenu", block);
      document.removeEventListener("copy", block);
      document.removeEventListener("cut", block);
      document.removeEventListener("dragstart", block);
      document.removeEventListener("selectstart", block);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("keyup", onKeyUp, true);
      document.body.style.userSelect = prev;
      document.body.classList.remove("exam-no-capture");
      ScreenGuardNative.disable();
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    };
  }, [active, onViolation]);

  const resume = async () => {
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {
      /* ignore */
    }
    setBlocked(false);
  };

  if (!active || !blocked) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-4 bg-black p-6 text-center text-white"
      role="alertdialog"
      aria-live="assertive"
    >
      <h2 className="text-2xl font-bold">Exam paused — content hidden</h2>
      <p className="max-w-sm text-sm text-white/80">
        Screen capture, tab switching and window blur are not allowed during the
        test. Reason: <span className="font-semibold">{reason}</span>.
      </p>
      <p className="text-xs text-white/60">
        Repeated violations are recorded and may invalidate your attempt.
      </p>
      <button
        onClick={resume}
        className="rounded-full bg-white px-6 py-2 text-sm font-semibold text-black"
      >
        Resume exam
      </button>
    </div>
  );
}
