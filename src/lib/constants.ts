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
    quotaWindows: 2,
    quotaSchedule: "At purchase, then month 3",
    queue: 3,
    quotaHint: "Entry cover for everyday consults and diagnosis",
    perks: [
      "Care Quota on consultation and diagnosis",
      "Normal digital appointment card",
      "Member wallet and unique funding account",
      "Share a Care Quota code with family",
      "Standard waiting-room standing",
    ],
  },
  plus: {
    id: "plus" as const,
    name: "Sure Health Plus",
    short: "Plus",
    priceHealth: 500,
    durationMonths: 9,
    quotaWindows: 3,
    quotaSchedule: "At purchase, then months 3 and 6",
    queue: 2,
    quotaHint: "Wider cover and faster reception attention",
    perks: [
      "Higher Care Quota than Base",
      "Faster queue than Base at reception",
      "Digital appointment card at member rate",
      "Audio call booking inside the app",
      "Share codes that carry Plus standing",
    ],
  },
  prime: {
    id: "prime" as const,
    name: "Sure Health Prime",
    short: "Prime",
    priceHealth: 1000,
    durationMonths: 12,
    quotaWindows: 4,
    quotaSchedule: "At purchase, then months 3, 6 and 9",
    queue: 1,
    quotaHint: "Highest cover, first in line, Prime lounge standing",
    perks: [
      "Highest Care Quota in the program",
      "Seen first at reception and in the waiting room",
      "Dedicated Prime seating area on site",
      "VIP digital card for immediate consultation",
      "Share codes that carry Prime standing",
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
  quota_refresh: "Care Quota refresh",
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
  { href: "/dashboard/missions", label: "Missions" },
  { href: "/dashboard/settings", label: "Settings" },
];

