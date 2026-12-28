"use client";

import Image from "next/image";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function ScannableRecordId({ value, label = "Record ID" }: { value: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setQr(null);
    setFailed(false);
    if (!open || !value) return;
    QRCode.toDataURL(value, {
      width: 360,
      margin: 3,
      errorCorrectionLevel: "H",
      color: { dark: "#000000", light: "#FFFFFF" },
    }).then((url) => {
      if (active) setQr(url);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [open, value]);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">{label}</span>
        <span className="font-mono text-xs font-semibold tracking-wide">{value}</span>
        <button
          type="button"
          className="text-xs font-semibold text-primary hover:underline"
          aria-expanded={open}
          onClick={() => setOpen((state) => !state)}
        >
          {open ? "Hide QR" : "Show QR"}
        </button>
      </div>
      {open ? (
        <div className="flex w-fit items-center gap-3 border border-border bg-white p-2">
          {qr ? (
            <Image src={qr} alt={`Scannable QR code for ${value}`} width={112} height={112} unoptimized />
          ) : (
            <div className="grid size-28 place-items-center text-center text-xs text-muted">
              {failed ? "QR unavailable" : "Preparing QR"}
            </div>
          )}
          <div className="max-w-36 text-xs text-black">
            <p className="font-semibold">{label}</p>
            <p className="mt-1 break-all font-mono">{value}</p>
            <p className="mt-2 text-gray-600">Scan at reception</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
