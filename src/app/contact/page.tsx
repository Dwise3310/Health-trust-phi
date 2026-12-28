import { Building2, Mail, Scale, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { PublicShell } from "@/components/public-shell";
import { HOSPITAL } from "@/lib/constants";

const CONTACTS = [
  {
    label: "Hospital and member care",
    email: HOSPITAL.email,
    detail: "Membership questions, appointments, care services and hospital enquiries.",
    Icon: Building2,
  },
  {
    label: "Platform and developer support",
    email: HOSPITAL.supportEmail,
    detail: "Account access, platform issues, website feedback and developer support.",
    Icon: Mail,
  },
  {
    label: "Privacy and personal data",
    email: HOSPITAL.privacyEmail,
    detail: "Personal data, privacy requests and questions about how account information is used.",
    Icon: ShieldCheck,
  },
  {
    label: "Legal, sponsor and institutional enquiries",
    email: HOSPITAL.legalEmail,
    detail: "Legal notices, sponsorship and formal institutional enquiries.",
    Icon: Scale,
  },
];

export default function ContactPage() {
  return (
    <PublicShell>
      <main className="mx-auto grid max-w-4xl gap-10 px-4 py-14 sm:py-18">
        <header className="max-w-2xl">
          <h1 className="text-4xl">Contact Sure Health</h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Reach the right team at Eastern Ryse Specialist Hospital or the Sure Health platform.
            Choose the email address that best matches your enquiry.
          </p>
        </header>

        <section className="grid gap-1">
          <h2 className="text-xl font-semibold">Contact channels</h2>
          <ul className="mt-3 divide-y divide-border border-y border-border">
            {CONTACTS.map(({ label, email, detail, Icon }) => (
              <li key={email} className="grid gap-3 py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="flex items-start gap-3">
                  <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0">
                    <h3 className="font-semibold">{label}</h3>
                    <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{detail}</p>
                  </div>
                </div>
                <a
                  href={`mailto:${email}`}
                  className="break-all text-sm font-semibold text-primary hover:underline sm:text-right"
                >
                  {email}
                </a>
              </li>
            ))}
          </ul>
        </section>

        <div className="split">
          <section className="grid content-start gap-2">
            <h2 className="text-xl font-semibold">Hospital location</h2>
            <p className="font-medium">{HOSPITAL.name}</p>
            <p className="text-sm leading-relaxed text-muted">
              Nigeria. The full street address and visitor directions will be published after the hospital location details are formally confirmed.
            </p>
          </section>

          <section className="grid content-start gap-2">
            <h2 className="text-xl font-semibold">Programme sponsor</h2>
            <p className="font-medium">{HOSPITAL.sponsor}</p>
            <p className="text-sm leading-relaxed text-muted">
              Programme sponsorship for Sure Health. For membership and service enquiries, use the hospital contact channels above.
            </p>
          </section>
        </div>

        <section className="grid gap-2 border-t border-border pt-6">
          <h2 className="text-lg font-semibold">Member account support</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-muted">
            Signed-in members can send an account-specific message from the Member desk.
            Replies from the hospital team are delivered to Notifications, not shown on this public page.
          </p>
          <Link href="/login?next=%2Fdashboard%2Fsupport" className="w-fit text-sm font-semibold text-primary hover:underline">
            Open member support
          </Link>
        </section>

        <p className="border-t border-border pt-5 text-xs leading-relaxed text-muted">
          Sure Health is not an emergency service. For urgent medical attention, go to the nearest emergency department.
        </p>
      </main>
    </PublicShell>
  );
}
