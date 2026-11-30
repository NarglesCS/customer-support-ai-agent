import type { Metadata } from "next";

import type { RootLayoutProps } from "./layout.types";
import "./globals.css";

export const metadata: Metadata = {
  title: "Customer Support AI",
  description:
    "A grounded support-agent demo with streaming chat, voice, mock tools, and live observability.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
