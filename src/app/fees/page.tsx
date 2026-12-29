import { LegalLayout } from "@/components/legal-layout";
import { createClient } from "@/lib/supabase/server";
import {
  CARD_PRICE_HEALTH,
  PHYSICAL_PRICES,
  TIERS,
  VIP_CARD_PRICE_HEALTH,
} from "@/lib/constants";
import { formatPrice } from "@/lib/utils";

export const metadata = { title: "Fees" };

export default async function Page() {
  const supabase = await createClient();
  const { data: rates } = supabase ? await supabase.rpc("sh_call_public_rates") : { data: null };
  const callRates = rates as { prime: number; plus: number; base: number; unsubscribed: number } | null;
  return (
    <LegalLayout title="Prices, with nothing hidden" kicker="Sure Health">
      <p>
        Every Health price below is also 100 naira per Health. If a
        payment provider later charges a bank fee, that fee will be shown
        on the confirm screen before you pay.
      </p>
      <p>Sure Health Base: {formatPrice(TIERS.base.priceHealth)}</p>
      <p>Sure Health Plus: {formatPrice(TIERS.plus.priceHealth)}</p>
      <p>Sure Health Prime: {formatPrice(TIERS.prime.priceHealth)}</p>
      <p>Normal digital card: {formatPrice(CARD_PRICE_HEALTH)}</p>
      <p>VIP digital card: {formatPrice(VIP_CARD_PRICE_HEALTH)}</p>
      <p>In-app audio calls are billed per connected minute, not upfront. Each participant is charged individually while connected. Current rates:</p>
      <p>Prime: {callRates ? callRates.prime : 0.25} Health/min (about ₦{((callRates?.prime ?? 0.25) * 100).toFixed(2)}).</p>
      <p>Plus: {callRates ? callRates.plus : 0.35} Health/min (about ₦{((callRates?.plus ?? 0.35) * 100).toFixed(2)}).</p>
      <p>Base: {callRates ? callRates.base : 0.50} Health/min (about ₦{((callRates?.base ?? 0.50) * 100).toFixed(2)}).</p>
      <p>Unsubscribed: {callRates ? callRates.unsubscribed : 0.75} Health/min (about ₦{((callRates?.unsubscribed ?? 0.75) * 100).toFixed(2)}).</p>
      {PHYSICAL_PRICES.map((c) => (
        <p key={c.minutes}>
          Physical booking {c.minutes} min: {formatPrice(c.health)}
        </p>
      ))}
    </LegalLayout>
  );
}
