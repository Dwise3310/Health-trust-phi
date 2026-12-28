# Sure Health Design System

This document is the project-specific design reference for Eastern Ryse Specialist Hospital's Sure Health platform. It is governed by the user's uploaded `MASTER-UI-UX-DESIGN-INSTRUCTION(1).md`. That instruction is the standing standard for every UI, UX, interaction, layout and interface-copy change. Apply the relevant specialist repository workflows before implementation; do not treat this summary as a replacement for the full instruction.

## Product and audience

- Product: healthcare membership and hospital-services portal.
- Primary audiences: members, reception staff, pharmacy staff, clinicians and administrators.
- Interface mode: **Operate** for dashboards and staff tools; **Persuade** only for public marketing and membership information.
- Product priorities: clarity, trust, accurate financial information, efficient staff workflows, accessibility and privacy.

## Established visual language

These are existing project decisions, not newly proposed styling:

- Light surfaces: background `#f4ede3`, text `#2a2318`, muted text `#6b5f4d`, primary green `#3f6b54`, card `#fff9f1`, border `#e4d5c0`.
- Dark surfaces: background `#16130f`, text `#f3ebe0`, muted text `#b5a894`, primary green `#7dba9a`, card `#1f1b16`, border `#3a3328`.
- Typography: Outfit for interface text and Fraunces for display headings, defined in `src/app/layout.tsx`.
- Icons: Lucide.
- Semantic colours and focus rings come from CSS variables in `src/app/globals.css`.
- Preserve both light and dark themes. Do not introduce a second visual system for routine dashboard components.

## Operational UI rules

- Design around the member's or staff member's actual task. Put the information needed to decide or act first.
- Prefer alignment, clear type hierarchy, whitespace and thin dividers to wrapping every value in a card.
- Keep table columns aligned, especially quantities, unit prices, amounts and statuses.
- Use tabular numerals for money, balances, quantities and identifiers.
- Use explicit labels for loading, empty, error, disabled and success states.
- Preserve keyboard operation, visible focus, semantic HTML and useful accessible names.
- Check narrow mobile screens as well as desktop. Avoid horizontal overflow in forms, tables, receipts and action rows.
- Use motion only when it communicates state or feedback. Respect reduced motion.
- Use clear, factual copy. Do not invent hospital contact details, service promises, rebates, transaction references or other claims.

## Pharmacy order and receipt pattern

- One paid checkout is one pharmacy order with a unique `SHO-...` order number and one or more item lines.
- Each line contains a product description, quantity, unit price and line amount.
- The member order card is a compact summary which expands to the full details.
- Reception can look up an order by number or scan its QR code.
- Member and reception print/download actions use the same A4 **Desk Record** format: hospital letterhead and printed/reference details; a two-column order metadata block; then a true four-column item table with **QTY / DESCRIPTION / PRICE / AMOUNT**.
- Table descriptions wrap naturally. Quantity stays left-aligned; unit prices and line amounts are right-aligned with tabular numerals.
- The receipt includes subtotal, actual rebate/discount, total, the Health wallet amount and its NGN equivalent, and the unchanged order QR code.
- Pharmacy prices and line totals are stored in Health. Receipts show the NGN equivalent using the configured `HEALTH_TO_NAIRA` rate, and separately state the Health wallet amount debited.
- Never fabricate a transaction ID or a rebate. Omit an unlinked transaction reference; show zero rebates when no discount was applied.
- The QR payload is the exact order number. Keep a quiet zone and enough physical pixels for scanners. Reception supports camera scan, QR-image upload and order-number entry for handheld scanners.

## Design review checklist

Before shipping a visual change:

1. Read the current UI/UX bible and relevant specialist instructions.
2. Inspect neighbouring flows, theme tokens and actual data.
3. Preserve working business logic and the incumbent design system.
4. Test realistic, long and empty content.
5. Check keyboard, touch, loading, failure and disabled states.
6. Verify desktop and mobile layouts and both themes.
7. Run lint/type checks and the production build.
8. State exactly what was tested and what remains unverified.


## Member dashboard and support

- The member home is an account overview, not a marketing dashboard. It shows the active plan and Care Quota, wallet balance and funding account, next appointment and confirmation status, latest pharmacy order, active family codes, patient-file completeness, recent wallet activity and mission progress.
- Dashboard context must come from the signed-in member's own data under RLS. Do not invent activity, performance metrics, account readiness or clinical information.
- Blood group and genotype are optional patient-file details. The dashboard may remind members to add them when known, but must never encourage guessing.
- Public `/contact` is a contact directory only. It lists confirmed hospital/platform email channels, the sponsor name and location information only to the level verified by the hospital. It is not a public chat or reply-history page.
- Signed-in members send account-specific enquiries from `/dashboard/support`. Admin replies are delivered through the member Notifications centre; do not display a public enquiry inbox or reply thread.
- Keep the member's contact form, contact channels and notification preferences distinct: messages are private account requests, contact emails are public channels, and replies are notifications.


## Financial, visit and reception records

- Withdrawals use unique `SHW-YYMMDD-XXXXXXXXXX` references. Deposits and test wallet credits use `SHD-...`; visits use `SHV-...`; pharmacy orders retain their existing `SHO-...` reference.
- Keep the numeric database primary key and existing wallet ledger references. Public references are additional, human-readable lookup IDs, not replacements.
- The member can reveal a QR for a withdrawal or visit ID. The admin Reception scanner routes scanned IDs by prefix and returns the matching full record.
- Admin Withdrawals / Deposits is a read-only history for deposits and test credits. Withdrawal processing remains actionable only for an open withdrawal; rejected withdrawals refund the original debit and retain the same public withdrawal reference.
- Search history by public reference, funding account, bank account, member identity or date. Keep the collapsed list brief, with full financial/bank details in an explicit detail modal.
- A financial detail modal uses a strong dimmed, blurred backdrop, closes on Escape or an outside click, and supports print/PDF export.
- Status language is deterministic: active Care Quota codes and successful transactions use bold green text; used, expired, cancelled, rejected or failed states use bold red text. Processing states remain neutral.
- Deposit history only includes real deposit transaction kinds and explicitly marked test credits. Rewards, referrals and refunded withdrawals are not deposit records.

## Branding uploads and staff administration

- The branding bucket permits JPEG, PNG, WebP, SVG and AVIF within a 5 MB limit. Keep public reads and staff/permission-gated writes; do not make the bucket writable by anonymous users.
- Staff accounts are provisioned by an authorised super admin. The staff member signs in at `/admin` and completes authenticator enrolment before entering the desk. The application does not send login passwords by email.
- Never store or reveal an existing login password. Password hashes are one-way; a super admin with a verified 2FA session can reissue a temporary password and share it through an approved private channel.
- Revoking staff access deactivates admin privileges and removes the invite while retaining the account's clinical and financial history for auditability.
- Built-in roles cannot be deleted. A custom role can only be deleted once all staff assignments and pending invites have been moved or removed.
- Admin navigation badges count outstanding actionable work, are permission-aware, and refresh periodically. Avoid counts on read-only or informational tabs.

## Reception workspace and staff access flow

The Reception workspace is divided into task-focused tabs:

- **Overview:** one manual lookup field for every current scannable reference, with a single Scan / upload QR entry point for camera scanning or image upload.
- **Care codes:** member, plan, allocation, remaining quota, use history and the actual-service redemption workflow.
- **Activity:** the signed-in receptionist's own recorded scans, lookups, print/download actions and Care Quota redemptions.
- **Work schedule:** super-admin only. Configure the shared staff access window, timezone and working days. This tab is not available to other roles.

The unified Reception lookup supports these existing public references:

- `SH-`: Care Quota code.
- `SC-`: appointment card.
- `SHV-`: visit record.
- `SHO-`: pharmacy order.
- `SHW-`: withdrawal.
- `SHD-`: deposit or test credit.

A handheld scanner types into the same lookup field. Camera scanning and QR-image upload feed the same lookup path. Do not create separate search boxes for each reference type.

Reception guidance must state what each reference reveals and include these precautions: verify the member using an additional detail; do not redeem Care Quota before service delivery; record only the actual percentage used; never reuse or guess codes; do not promise a financial status that the record does not confirm; stop and escalate mismatches. Lookups, scans, print/download actions and Care Quota redemptions are audit logged against the staff account.

### Staff invitation and first access

- A verified super admin creates an invitation with the staff email, a role and a private one-time access code of at least 12 characters.
- The code is stored as a password hash and can only be redeemed once. It is not emailed automatically by the platform; the super admin shares the email and code through an approved private channel.
- New staff accounts use the email and code to create their login, then verify the email if Supabase email confirmation is enabled.
- An existing Sure Health member invited to staff access signs in with their existing password and also supplies the invitation code. Do not overwrite an existing member password to provision staff access.
- The invitation is accepted only after the authenticated user redeems the code. First-time staff enrol and verify an authenticator, replace the temporary code with a private password, then enter the desk.
- Authenticator enrolment is one-time unless a super admin explicitly resets it. Passwords and existing access codes are never displayed to administrators.
- The super admin can change staff roles, pause/restore or revoke access, reset 2FA, and rotate a temporary code after a verified 2FA check.
- All admin sections remain visible to staff, but sections outside the assigned role are visibly locked and cannot be opened.

### Work-hours enforcement

- A super-admin-only Work schedule controls staff check-in opening time, desk closing time, timezone and working days.
- Schedule enforcement is disabled until hospital management confirms and enables the actual hours. The interface's 08:00–17:00 values are editable starting defaults, not hospital policy.
- At closing, staff sessions are automatically locked and signed out. Staff cannot unlock the desk outside the configured window. The database enforces the time window on protected staff operations; client-side sign-out is an additional usability layer.
- Super-admin access is exempt so the schedule can be managed and emergencies can be handled.

### Financial record identifiers

- Display one withdrawal/deposit public record ID, not a second duplicate reference.
- In the financial detail modal and printable/downloadable receipt, retain the **Wallet transaction ID (internal)** and omit the duplicate **Internal reference** row.
- There is currently no dedicated 10-character alphanumeric member ID. The referral code is not a member ID. Keep funding account number available for financial search and identification until a real member ID is introduced.
