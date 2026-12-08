import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "ChurchFlow for TKCA",
  description: "Serving schedule for The King's Court Atlanta — ChurchFlow, powered by LeadRushAI",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/favicon.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "TKCA Serve", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#24417C", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
