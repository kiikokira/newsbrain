import type { Metadata } from "next";
import type { ReactNode } from "react";
import Sidebar from "../components/Sidebar";
import { ThemeProvider, ThemeToggle } from "../components/ThemeProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "NewsBrain",
  description: "ニュースを読み、理解を育てる学習アプリ",
};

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
              <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 md:px-6">
                {children}
              </main>
            </div>
          </div>
        </ThemeProvider>
      </body>
    </html>
  );
}
