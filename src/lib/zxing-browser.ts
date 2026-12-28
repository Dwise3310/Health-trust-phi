export type ZXingResult = {
  getText(): string;
};

export type ZXingControls = {
  stop(): void;
};

export type ZXingReader = {
  decodeFromVideoDevice(
    deviceId: string | undefined,
    video: HTMLVideoElement,
    callback: (result?: ZXingResult, error?: unknown, controls?: ZXingControls) => void,
  ): Promise<ZXingControls>;
  decodeFromImageUrl(url: string): Promise<ZXingResult>;
};

export type ZXingBrowser = {
  BrowserQRCodeReader: new () => ZXingReader;
};

declare global {
  interface Window {
    ZXingBrowser?: ZXingBrowser;
  }
}

let zxingLoadPromise: Promise<ZXingBrowser> | null = null;

/**
 * Lazily loads the pinned ZXing UMD browser bundle only when Reception opens
 * the scanner. UMD is the package's documented browser script entry point.
 */
export function loadZXingBrowser(): Promise<ZXingBrowser> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("QR scanning is only available in a browser."));
  }

  if (window.ZXingBrowser) return Promise.resolve(window.ZXingBrowser);
  if (zxingLoadPromise) return zxingLoadPromise;

  zxingLoadPromise = new Promise<ZXingBrowser>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-zxing-browser='true']");
    const script = existing || document.createElement("script");
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const clearTimeoutGuard = () => {
      if (timeout) clearTimeout(timeout);
    };

    const fail = (message: string) => {
      clearTimeoutGuard();
      script.remove();
      zxingLoadPromise = null;
      reject(new Error(message));
    };

    const onLoad = () => {
      clearTimeoutGuard();
      script.dataset.loaded = "true";
      if (window.ZXingBrowser) {
        resolve(window.ZXingBrowser);
      } else {
        fail("The QR scanner loaded without its browser API.");
      }
    };

    const onError = () => {
      fail("The QR scanner could not be downloaded. Enter the order number or upload a QR image instead.");
    };

    if (existing?.dataset.loaded === "true") {
      fail("The QR scanner did not initialise. Refresh the page and try again.");
      return;
    }

    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });

    if (!existing) {
      script.src = "https://unpkg.com/@zxing/browser@0.2.1/umd/zxing-browser.min.js";
      script.async = true;
      script.dataset.zxingBrowser = "true";
      document.head.appendChild(script);
    }

    timeout = setTimeout(() => {
      fail("The QR scanner took too long to load. Enter the order number or upload a QR image instead.");
    }, 15000);
  });

  return zxingLoadPromise;
}
