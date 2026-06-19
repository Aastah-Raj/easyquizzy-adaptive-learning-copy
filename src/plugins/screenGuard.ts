import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * Native bridge for blocking screen capture during exams.
 *
 * - Android: toggles WindowManager FLAG_SECURE on the host Activity.
 *   FLAG_SECURE blocks screenshots, screen recording (incl. media projection)
 *   and hides the window from non-secure displays / app switcher previews.
 * - iOS: hides the key window behind a blur overlay when the OS reports a
 *   screen-capture event (UIScreen.capturedDidChangeNotification) and when
 *   the app enters background / app switcher, plus posts
 *   userDidTakeScreenshotNotification listener for logging.
 *   (iOS does not let apps block screenshots, but the blur prevents the
 *    captured frame from showing exam content.)
 * - Web fallback: no-op; the existing ScreenGuard React overlay handles it.
 */
export interface ScreenGuardPlugin {
  enable(): Promise<void>;
  disable(): Promise<void>;
}

const Native = registerPlugin<ScreenGuardPlugin>("ScreenGuard", {
  web: {
    enable: async () => undefined,
    disable: async () => undefined,
  },
});

export const ScreenGuardNative = {
  isNative: () => Capacitor.isNativePlatform(),
  async enable() {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await Native.enable();
    } catch {
      /* plugin missing in this build — degrade gracefully */
    }
  },
  async disable() {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await Native.disable();
    } catch {
      /* ignore */
    }
  },
};
