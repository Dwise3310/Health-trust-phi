"use client";

import Image from "next/image";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import {
  downloadPharmacyReceipt,
  printPharmacyReceipt,
  type PharmacyReceipt,
} from "@/lib/order-receipts";

export function PharmacyOrderReceiptActions({ order, onPrint, onDownload }: { order: PharmacyReceipt; onPrint?: () => Promise<void> | void; onDownload?: () => Promise<void> | void }) {
  const { toast } = useToast();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    setQrDataUrl(null);
    setQrError(false);

    QRCode.toDataURL(order.orderNumber, {
      width: 512,
      margin: 4,
      errorCorrectionLevel: "H",
      color: { dark: "#000000", light: "#FFFFFF" },
    })
      .then((value) => {
        if (active) setQrDataUrl(value);
      })
      .catch(() => {
        if (active) setQrError(true);
      });

    return () => {
      active = false;
    };
  }, [order.orderNumber]);

  async function printReceipt() {
    try {
      await onPrint?.();
      const opened = printPharmacyReceipt(order, qrDataUrl);
      if (!opened) toast("The receipt window was blocked. Allow pop-ups for Sure Health, then try again.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "The print action could not be recorded.");
    }
  }

  async function downloadReceipt() {
    setDownloading(true);
    try {
      await onDownload?.();
      await downloadPharmacyReceipt(
        order,
        `pharmacy-receipt-${order.orderNumber}.pdf`,
        qrDataUrl,
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : "The PDF could not be created.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="flex min-w-0 items-center gap-3">
        {qrDataUrl ? (
          <Image
            src={qrDataUrl}
            width={164}
            height={164}
            unoptimized
            alt={`Scannable QR code for order ${order.orderNumber}`}
            className="size-[164px] shrink-0 rounded-sm border border-border bg-white p-2"
          />
        ) : (
          <div
            className="grid size-[164px] shrink-0 place-items-center border border-border bg-white p-3 text-center text-xs text-muted"
            role="status"
          >
            {qrError ? "QR code unavailable" : "Preparing QR code"}
          </div>
        )}
        <div className="min-w-0">
          <p className="text-sm font-semibold">Order QR code</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Reception can scan this code to retrieve your full order.
          </p>
          <p className="mt-2 break-all font-mono text-xs font-semibold">{order.orderNumber}</p>
          {order.transactionId ? (
            <p className="mt-1 break-all font-mono text-xs text-muted">Trans ID: {order.transactionId}</p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-semibold transition-colors hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={printReceipt}
        >
          Print receipt
        </button>
        <button
          type="button"
          className="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-fg transition-opacity hover:opacity-90 disabled:opacity-50"
          disabled={downloading}
          onClick={() => void downloadReceipt()}
        >
          {downloading ? "Preparing PDF" : "Download PDF"}
        </button>
      </div>
    </div>
  );
}
