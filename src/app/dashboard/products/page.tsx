"use client";

import { ChevronDown, ShoppingBag, X } from "lucide-react";
import { PharmacyOrderReceiptActions } from "@/components/pharmacy-order-receipt-actions";
import { useEffect, useMemo, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { useLoading } from "@/components/loading-provider";
import { PageHeader } from "@/components/ui";
import { useToast } from "@/components/toast";
import { CATALOG, type CatalogItem } from "@/lib/catalog";
import { formatNaira, nairaFromHealth, formatHealth } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";

type BagLine = { key: number; item: CatalogItem };
type ReceiptMember = {
  name: string;
  email: string;
  phone: string;
  tier: string | null;
};

type OrderItem = {
  id: number;
  sku: string | null;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
};

type Order = {
  id: number;
  order_number: string;
  transaction_id: string | null;
  title: string;
  item_count: number;
  items: OrderItem[];
  amount: number;
  fulfill: string;
  status: string;
  carrier: string | null;
  tracking: string | null;
  address: string | null;
  phone: string | null;
  state: string | null;
  landmark: string | null;
  note: string | null;
  at: string;
};

const STEP: Record<string, string> = {
  paid: "Paid, waiting on the pharmacy",
  open: "Paid, waiting on the pharmacy",
  preparing: "Pharmacy is preparing it",
  ready: "Ready for pickup at the dispensary",
  dispatched: "On the way",
  delivered: "Delivered",
  done: "Delivered",
};

let nextKey = 1;

export default function PharmacyPage() {
  const { toast } = useToast();
  const { start, stop } = useLoading();
  const [group, setGroup] = useState(CATALOG[0].id);
  const [bag, setBag] = useState<BagLine[]>([]);
  const [uid, setUid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [method, setMethod] = useState<"pickup" | "delivery">("pickup");
  const [phone, setPhone] = useState("");
  const [stateName, setStateName] = useState("");
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [receiptMember, setReceiptMember] = useState<ReceiptMember>({
    name: "",
    email: "",
    phone: "",
    tier: null,
  });

  const current = useMemo(() => CATALOG.find((g) => g.id === group) || CATALOG[0], [group]);
  const total = bag.reduce((n, line) => n + line.item.health, 0);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      setUid(data.user.id);
      const [boardResult, profileResult, subscriptionResult] = await Promise.all([
        supabase.rpc("sh_my_board"),
        supabase.from("profiles").select("full_name,phone").eq("id", data.user.id).maybeSingle(),
        supabase.from("subscriptions").select("tier").eq("user_id", data.user.id).eq("active", true).gt("expires_at", new Date().toISOString()).order("started_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      const board = boardResult.data;
      const list = board && typeof board === "object" && "orders" in board
        ? (board as { orders: Order[] }).orders
        : [];
      setOrders(Array.isArray(list) ? list : []);
      setReceiptMember({
        name: profileResult.data?.full_name || data.user.user_metadata?.full_name || "Sure Health member",
        email: data.user.email || "",
        phone: profileResult.data?.phone || "",
        tier: subscriptionResult.data?.tier || null,
      });
    });
  }, []);

  function add(item: CatalogItem) {
    setBag((list) => [...list, { key: nextKey++, item }]);
    toast(`${item.name} added`);
  }

  function remove(key: number) {
    setBag((list) => list.filter((l) => l.key !== key));
  }

  async function checkout() {
    const supabase = createClient();
    if (!supabase || !uid) {
      toast("Could not reach the dispensary. Try again.");
      return;
    }
    if (bag.length === 0) return;
    if (method === "delivery" && address.trim().length < 5) {
      toast("Delivery needs a street address.");
      return;
    }

    setBusy(true);
    start("Placing your order");
    const { data, error } = await supabase.rpc("sh_checkout_order", {
      p_items: bag.map((line) => ({ sku: line.item.sku, quantity: 1 })),
      p_method: method,
      p_phone: phone,
      p_state: stateName,
      p_address: address,
      p_landmark: landmark,
      p_note: "",
    });
    stop();
    setBusy(false);

    if (error) {
      toast(error.message);
      return;
    }

    const order = data as { order_number?: string; item_count?: number; total_health?: number };
    setBag([]);
    toast(`Order ${order.order_number || "placed"} received · ${order.item_count ?? bag.length} item(s)`);
    const { data: board, error: boardError } = await supabase.rpc("sh_my_board");
    if (boardError) {
      toast("Your order was placed. Refresh the page to see its tracking details.");
      return;
    }
    const list = board && typeof board === "object" && "orders" in board
      ? (board as { orders: Order[] }).orders
      : [];
    setOrders(Array.isArray(list) ? list : []);
  }

  return (
    <main className="grid gap-6">
      <PageHeader eyebrow="Care" title="Pharmacy and devices">
        Stock from the campus dispensary. Everything here is paid in Health from your wallet.
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px] lg:items-start">
        <div className="grid gap-5">
          <div role="tablist" aria-label="Categories" className="flex gap-1 overflow-x-auto border-b border-border">
            {CATALOG.map((g) => {
              const on = g.id === group;
              return (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setGroup(g.id)}
                  className={`relative min-h-10 shrink-0 px-3 text-sm font-semibold ${
                    on ? "text-primary" : "text-muted"
                  }`}
                >
                  {g.title}
                  {on ? <span className="tab-mark" /> : null}
                </button>
              );
            })}
          </div>

          <div>
            <h2 className="text-xl">{current.title}</h2>
            <p className="mt-1 text-sm text-muted">{current.blurb}</p>
          </div>

          <ul className="rows">
            {current.items.map((item) => (
              <li key={item.id} className="grid gap-3">
                <div>
                  <p className="font-semibold">{item.name}</p>
                  <p className="mt-1 text-sm text-muted">{item.blurb}</p>
                  <p className="mt-2 font-mono text-xs text-muted">{item.sku}</p>
                </div>
                <div className="mt-auto flex items-end justify-between gap-3">
                  <div>
                    <p className="font-semibold tabular-nums">{formatHealth(item.health)}</p>
                    <p className="text-xs text-muted">about {formatNaira(nairaFromHealth(item.health))}</p>
                  </div>
                  <ActionButton variant="secondary" size="sm" onClick={() => add(item)}>
                    Add to bag
                  </ActionButton>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <aside className="grid content-start gap-4 border-t border-border pt-6 lg:sticky lg:top-24 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0" aria-label="Bag">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-xl">
              <ShoppingBag className="size-5 text-primary" aria-hidden /> Bag
            </h2>
            <span className="text-sm text-muted">{bag.length} {bag.length === 1 ? "item" : "items"}</span>
          </div>

          {bag.length === 0 ? (
            <p className="text-sm text-muted">Your bag is empty. Add an item to start.</p>
          ) : (
            <ul className="grid gap-3">
              {bag.map((line) => (
                <li key={line.key} className="flex items-start justify-between gap-3 text-sm">
                  <div>
                    <p className="font-semibold">{line.item.name}</p>
                    <p className="text-xs text-muted tabular-nums">{line.item.health} Health</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => remove(line.key)}
                    className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:text-fg"
                    aria-label={`Remove ${line.item.name}`}
                    disabled={busy}
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="border-t border-border pt-4">
            <p className="text-sm font-semibold">How you want it</p>
            <div className="mt-2 flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" name="method" checked={method === "pickup"} onChange={() => setMethod("pickup")} />
                Pickup at the hospital
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="method" checked={method === "delivery"} onChange={() => setMethod("delivery")} />
                Delivery
              </label>
            </div>
            {method === "delivery" ? (
              <div className="mt-3 grid gap-2">
                <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone for the courier" className="rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
                <input value={stateName} onChange={(e) => setStateName(e.target.value)} placeholder="State" className="rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
                <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street address" className="rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
                <input value={landmark} onChange={(e) => setLandmark(e.target.value)} placeholder="Landmark" className="rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted">You will see a notice here when the dispensary says it is ready.</p>
            )}
          </div>

          <div className="border-t border-border pt-4">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted">Total</span>
              <span className="font-semibold tabular-nums">{formatHealth(total)}</span>
            </div>
            <p className="mt-1 text-right text-xs text-muted">about {formatNaira(nairaFromHealth(total))}</p>
          </div>

          <ActionButton variant="primary" onClick={checkout} disabled={bag.length === 0 || busy}>
            {busy ? "Paying" : bag.length === 0 ? "Pay bag" : `Pay ${formatHealth(total)}`}
          </ActionButton>
        </aside>
      </div>

      <section className="grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl">Your orders</h2>
            <p className="mt-1 text-sm text-muted">Each checkout has its own order number. Open an order to view its items and delivery details.</p>
          </div>
          <span className="text-xs text-muted">{orders.length} {orders.length === 1 ? "order" : "orders"}</span>
        </div>

        {orders.length === 0 ? (
          <p className="border border-border px-4 py-8 text-sm text-muted">No orders yet. Orders you pay for will appear here.</p>
        ) : (
          <ul className="grid gap-3">
            {orders.map((order) => {
              const contents = order.items.reduce<Record<string, OrderItem>>((acc, item) => {
                const key = item.sku || item.name;
                const currentLine = acc[key];
                acc[key] = currentLine
                  ? { ...currentLine, quantity: currentLine.quantity + Number(item.quantity), line_total: Number(currentLine.line_total) + Number(item.line_total) }
                  : { ...item, quantity: Number(item.quantity), line_total: Number(item.line_total) };
                return acc;
              }, {});
              const preview = Object.values(contents);
              const previewText = preview.slice(0, 2).map((item) =>
                item.quantity > 1 ? `${item.name} × ${item.quantity}` : item.name
              ).join(", ");
              const more = preview.length > 2 ? ` + ${preview.length - 2} more` : "";

              return (
                <li key={order.id}>
                  <details className="group rounded-xl border border-border bg-card">
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-4 [&::-webkit-details-marker]:hidden">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold">{order.order_number}</span>
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                            {STEP[order.status] || order.status}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-sm font-medium">{previewText || order.title}{more}</p>
                        <p className="mt-1 text-xs text-muted">
                          {order.item_count} {order.item_count === 1 ? "item" : "items"} · {new Date(order.at).toLocaleDateString("en-NG")}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <p className="font-semibold tabular-nums">{formatHealth(Number(order.amount))}</p>
                          <p className="text-xs text-muted">{order.fulfill === "delivery" ? "Delivery" : "Pickup"}</p>
                        </div>
                        <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
                      </div>
                    </summary>

                    <div className="grid gap-4 border-t border-border p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-xs uppercase tracking-wide text-muted">Order contents</p>
                          <p className="mt-1 text-sm font-semibold">{order.item_count} units · {formatHealth(Number(order.amount))}</p>
                        </div>
                        <span className="break-all font-mono text-xs text-muted">
                          {order.transaction_id ? `Trans ID: ${order.transaction_id}` : "Transaction reference unavailable"}
                        </span>
                      </div>

                      <div className="grid gap-2">
                        {preview.map((item) => (
                          <div key={item.sku || item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b border-border pb-2 text-sm last:border-0">
                            <div>
                              <p className="font-medium">{item.name}</p>
                              <p className="text-xs text-muted">Qty {item.quantity} · {formatHealth(Number(item.unit_price))} each</p>
                            </div>
                            <p className="font-semibold tabular-nums">{formatHealth(Number(item.line_total))}</p>
                          </div>
                        ))}
                      </div>

                      <PharmacyOrderReceiptActions
                        order={{
                          orderNumber: order.order_number,
                          transactionId: order.transaction_id,
                          createdAt: order.at,
                          totalHealth: Number(order.amount),
                          fulfilment: order.fulfill,
                          status: STEP[order.status] || order.status,
                          memberName: receiptMember.name,
                          memberEmail: receiptMember.email,
                          memberPhone: receiptMember.phone,
                          memberTier: receiptMember.tier,
                          deliveryPhone: order.fulfill === "delivery" ? order.phone : null,
                          deliveryAddress: order.address,
                          deliveryState: order.state,
                          deliveryLandmark: order.landmark,
                          courier: order.carrier,
                          trackingReference: order.tracking,
                          note: order.note,
                          items: preview.map((item) => ({
                            sku: item.sku,
                            name: item.name,
                            quantity: Number(item.quantity),
                            unitPriceHealth: Number(item.unit_price),
                            lineTotalHealth: Number(item.line_total),
                          })),
                        }}
                      />

                      <div className="grid gap-1 text-sm">
                        <p className="font-semibold">{order.fulfill === "delivery" ? "Delivery details" : "Pickup at Eastern Ryse"}</p>
                        {order.fulfill === "delivery" ? (
                          <>
                            {order.phone ? <p className="text-muted">{order.phone}</p> : null}
                            {[order.address, order.landmark, order.state].filter(Boolean).map((part) => (
                              <p key={part} className="text-muted">{part}</p>
                            ))}
                          </>
                        ) : (
                          <p className="text-muted">We’ll notify you when the pharmacy marks your order ready.</p>
                        )}
                        {order.carrier ? <p className="text-muted">Courier: {order.carrier}</p> : null}
                        {order.tracking ? <p className="text-muted">Waybill: {order.tracking}</p> : null}
                        {order.note ? <p className="text-muted">Note: {order.note}</p> : null}
                      </div>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}

