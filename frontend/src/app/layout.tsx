import type { Metadata } from "next";
import { Be_Vietnam_Pro, Bricolage_Grotesque, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// Downloaded at build time and served from our own host: browsers never contact Google.
const sans = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600"],
  variable: "--font-be-vietnam",
});
const display = Bricolage_Grotesque({
  subsets: ["latin", "vietnamese"],
  weight: "600",
  variable: "--font-bricolage",
});
const mono = JetBrains_Mono({
  subsets: ["latin", "vietnamese"],
  weight: "400",
  variable: "--font-jetbrains",
});

export const metadata: Metadata = {
  title: "Private AI",
  description: "Trợ lý AI nội bộ của công ty",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={`${sans.variable} ${display.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
