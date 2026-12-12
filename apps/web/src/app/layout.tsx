import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "CareCompanion",
  description: "A hospital operations and patient coordination demo.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
