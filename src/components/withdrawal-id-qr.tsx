"use client";

import Image from "next/image";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useToast } from "@/components/toast";

export function WithdrawalIdQr({ value }: { value: string }) {
  const { toast } = useToast();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, {
      width: 320,
      margin: 4,
      errorCorrectionLevel: "H",
      color: { dark: "#000000", light: "#FFFFFF" },
    }).then((data) => {
      if (alive) setSrc(data);
    }).catch(() => {
      if (alive) setSrc(null);
    });
    return () => { alive = false; };
  }, [value]);

  return (
    <div className="flex items-center gap-3">
      {src ? (
        <Image src={src} width={88} height={88} unoptimized alt={`QR code for ${value}`} className="size-[88px] rounded bg-white p-1" />
      ) : (
        <div className="grid size-[88px] place-items-center rounded border border-border text-[10px] text-muted">Preparing QR</div>
      )}
      <div className="grid gap-1">
        <p className="font-mono text-xs font-semibold">{value}</p>
        <button type="button" className="w-fit text-xs font-semibold text-primary" onClick={() => {
          void navigator.clipboard.writeText(value).then(() => toast("Withdrawal ID copied")).catch(() => toast(value));
        }}>Copy ID</button>
        <p className="text-[11px] text-muted">Reception can scan this ID.</p>
      </div>
    </div>
  );
}
