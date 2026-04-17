import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Site Audit AI — Grounded performance + SEO audits",
  description:
    "Paste a URL. Get a structured, grounded performance and SEO audit in under a minute. Built for sales teams.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="antialiased">
      <body>{children}</body>
    </html>
  );
}
