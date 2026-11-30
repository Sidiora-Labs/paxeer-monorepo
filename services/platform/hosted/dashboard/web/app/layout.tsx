import type { Metadata, Viewport } from "next";
import "./globals.css";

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
    <html lang="en">
      <head>
        <style>{`
          @font-face {
            font-family: InterFallback;
            src: local("Arial"), local("Liberation Sans");
            size-adjust: 107.4%;
            ascent-override: 90.2%;
            descent-override: 22.48%;
            line-gap-override: 0%;
          }
        `}</style>
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
