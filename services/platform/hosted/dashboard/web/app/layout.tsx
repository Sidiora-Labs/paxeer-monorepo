import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const manrope = localFont({
  src: [
    { path: "./fonts/manrope-medium.otf", weight: "500", style: "normal" },
    { path: "./fonts/manrope-semibold.otf", weight: "600", style: "normal" },
    { path: "./fonts/manrope-bold.otf", weight: "700", style: "normal" },
  ],
  variable: "--font-manrope",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LayerX Developer",
  other: { "text-scale": "scale" },
  description:
    "API keys, usage, protocol requests, webhook delivery and verified receipts",
};

export const viewport: Viewport = { colorScheme: "light dark" };

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={manrope.variable}>
      <body>{children}</body>
    </html>
  );
}
