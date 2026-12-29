import { LegalLayout } from "@/components/legal-layout";
import {
  CARD_PRICE_HEALTH,
  PHYSICAL_PRICES,
  TIERS,
  VIP_CARD_PRICE_HEALTH,
} from "@/lib/constants";
import { formatPrice } from "@/lib/utils";

export const metadata = { title: "Fees" };

export default function Page() {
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
      <p>In-app audio calls are billed per connected minute, not upfront. Current starting rates are Prime 0.25 Health/min, Plus 0.35 Health/min, Base 0.50 Health/min and unsubscribed 0.75 Health/min. The rate shown before joining is the rate that applies to your account.</p>
      {PHYSICAL_PRICES.map((c) => (
        <p key={c.minutes}>
          Physical booking {c.minutes} min: {formatPrice(c.health)}
        </p>
      ))}
    </LegalLayout>
  );
}
