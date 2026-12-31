import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BharatTrader AI",
  description: "Indian market intelligence and paper trading research platform",
};

export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" as const, themeColor: "#ffffff" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
