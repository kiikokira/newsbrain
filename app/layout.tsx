import type { Metadata } from "next";
import type { ReactNode } from "react";
import Sidebar from "../components/Sidebar";
import { ThemeProvider, ThemeToggle } from "../components/ThemeProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "NewsBrain",
  description: "ニュースを読み、理解を育てる学習アプリ",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "NewsBrain",
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8fafc" },
    { media: "(prefers-color-scheme: dark)", color: "#020617" },
  ],
};

function SwRegister() {
  return (
    <script
      dangerouslySetInnerHTML={{
        __html: `if('serviceWorker' in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});}`,
      }}
    />
  );
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <div className="flex min-h-screen flex-col md:flex-row">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col">
              <header className="hidden items-center justify-end border-b border-slate-200 px-6 py-3 md:flex dark:border-slate-800">
                <ThemeToggle />
              </header>
              <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-24 pt-6 md:px-6 md:pb-8 md:pt-8">
                {children}
              </main>
            </div>
          </div>
        </ThemeProvider>
        <SwRegister />
      </body>
    </html>
  );
}
