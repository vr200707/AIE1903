import type { Metadata } from "next";
import "./globals.css";
import "./alpine.css";
import PortalGate from "@/components/PortalGate";
import ScrollReveal from "@/components/ScrollReveal";
import { IdentityProvider } from "@/components/IdentityProvider";
import { ArchiveProvider } from "@/components/ArchiveProvider";
import { QaHistoryProvider } from "@/components/QaHistoryProvider";

export const metadata: Metadata = {
  title: "Candidate Profile Analysis",
  description: "AI-assisted faculty hiring workflow with evidence-grounded candidate profiles",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="relative min-h-full">
        <ArchiveProvider>
          <IdentityProvider>
            <QaHistoryProvider>
              <PortalGate>{children}</PortalGate>
              <ScrollReveal />
            </QaHistoryProvider>
          </IdentityProvider>
        </ArchiveProvider>
      </body>
    </html>
  );
}
