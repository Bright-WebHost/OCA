import "./globals.css";
import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "One Craving Away · OCA",
  description: "Explore the One Craving Away menu and place your order.",
  icons: { icon: "/oca-favicon.png" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
