export const HOSPITAL = {
  name: "Eastern Ryse Specialist Hospital",
  program: "Sure Health",
  sponsor: "FarmGreat West Africa LLC",
  country: "Nigeria",
  email: "care@surehealth.ng",
  privacyEmail: "privacy@surehealth.ng",
  legalEmail: "legal@surehealth.ng",
  supportEmail: "support@surehealth.ng",
  phone: "+234 000 000 0000",
  address:
    "Eastern Ryse Specialist Hospital, Nigeria. Exact street address will be published once the hospital pack is confirmed.",
};

export const TIERS = {
  base: {
    id: "base" as const,
    name: "Sure Health Base",
    short: "Base",
    priceHealth: 250,
    durationMonths: 6,
    inherits: null,
    queue: 3,
    quotaHint: "Core cover for everyday consultations and diagnosis.",
    perks: [
      "Care Quota for consultations and diagnosis",
      "Standard digital appointment card",
      "Your own Health wallet and funding account",
      "Share Care Quota with family using a code",
      "Standard waiting-room priority",
    ],
  },
  plus: {
    id: "plus" as const,
    name: "Sure Health Plus",
    short: "Plus",
    priceHealth: 500,
    durationMonths: 9,
    inherits: "Everything in Base, and:",
    queue: 2,
    quotaHint: "More Care Quota, faster reception service and in-app audio consultations.",
    perks: [
      "More Care Quota than Base",
      "Faster reception queue",
      "Reduced-price digital appointment card",
      "Book audio consultations in the app",
      "Family codes carry Plus queue priority",
    ],
  },
  prime: {
    id: "prime" as const,
    name: "Sure Health Prime",
    short: "Prime",
    priceHealth: 1000,
    durationMonths: 12,
    inherits: "Everything in Plus, and:",
    queue: 1,
    quotaHint: "Our highest level of cover, first priority at reception and dedicated Prime seating.",
    perks: [
      "The highest Care Quota in the programme",
      "First priority at reception and in the waiting room",
      "Dedicated Prime seating area",
      "VIP digital appointment card for priority consultation",
      "Family codes carry Prime queue priority",
    ],
  },
};

export type TierId = keyof typeof TIERS;

export const REFERRAL_PERCENT: Record<TierId, Record<TierId, number>> = {
  base: { base: 3, plus: 5, prime: 7 },
  plus: { base: 5, plus: 8, prime: 11 },
  prime: { base: 7, plus: 11, prime: 15 },
};

export const CARD_PRICE_HEALTH = 50;
export const VIP_CARD_PRICE_HEALTH = 90;

export const CALL_PRICES = [
  { minutes: 25, health: 50 },
  { minutes: 60, health: 110 },
];

export const PHYSICAL_PRICES = [
  { minutes: 30, health: 40 },
  { minutes: 60, health: 80 },
  { minutes: 90, health: 110 },
];

export const HEALTH_TO_NAIRA = 100;

// Test-mode faucet. On unless NEXT_PUBLIC_TEST_FAUCET=false.
// Turn it off before go-live so members cannot credit themselves.
export const TEST_FAUCET = process.env.NEXT_PUBLIC_TEST_FAUCET !== "false";

export const KIND_LABELS: Record<string, string> = {
  membership: "Membership",
  product: "Pharmacy order",
  card: "Appointment card",
  visit: "Visit booked",
  appointment: "Visit booked",
  withdraw_request: "Withdrawal",
  code_issue: "Care Quota code",
  code_cancel: "Care Quota code cancelled",
  care_code: "Care Quota code",
  mission: "Mission reward",
  referral_cashback: "Referral cashback",
  deposit: "Deposit",
  test_credit: "Test credit",
};

export const COVERED_UNDER_QUOTA = [
  "First consult with the assigned clinician",
  "Follow-up consult inside the same Care Quota window",
  "Basic diagnosis work-up the consultant confirms as covered",
  "On-site review of results tied to that consult",
];

export const NOT_COVERED_UNDER_QUOTA = [
  "Surgery and theatre time (priced separately)",
  "In-patient boarding and meals",
  "Drugs from the dispensary (pay from wallet or cash)",
  "Industrial pharmacy special orders",
  "Anything the consultant marks as outside quota on site",
];

export const NAV = [
  { href: "/", label: "Home" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/tiers", label: "Tiers" },
  { href: "/referrals", label: "Referrals" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/updates", label: "Updates" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

export const DASH_NAV = [
  { href: "/dashboard", label: "Overview" },
  { href: "/dashboard/wallet", label: "Wallet" },
  { href: "/dashboard/products", label: "Products" },
  { href: "/dashboard/appointments", label: "Appointments" },
  { href: "/dashboard/membership", label: "Membership" },
  { href: "/dashboard/withdraw", label: "Withdraw" },
  { href: "/dashboard/referrals", label: "Referrals" },
  { href: "/dashboard/notifications", label: "Notifications" },
  { href: "/dashboard/support", label: "Support" },
  { href: "/dashboard/missions", label: "Missions" },
  { href: "/dashboard/settings", label: "Settings" },
];

