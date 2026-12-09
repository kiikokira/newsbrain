"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  FileSearch,
  GraduationCap,
  History,
  Home,
  Library,
  Map,
  Menu,
  MessageCircleQuestion,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react";
import { ThemeToggle } from "./ThemeProvider";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export function getAppNav(): NavItem[] {
  return [
    { href: "/", label: "ホーム", icon: Home },
    { href: "/analyze", label: "分析", icon: FileSearch },
    { href: "/library", label: "ライブラリ", icon: Library },
    { href: "/map", label: "マップ", icon: Map },
    { href: "/review", label: "復習", icon: History },
    { href: "/coach", label: "コーチ", icon: GraduationCap },
    { href: "/ask", label: "質問", icon: MessageCircleQuestion },
    { href: "/settings", label: "設定", icon: Settings },
  ];
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const nav = getAppNav();
  return (
    <nav aria-label="アプリナビ" className="flex flex-col gap-1">
      {nav.map((item) => {
        const Icon = item.icon;
        const active =
          item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
              active
                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <Icon size={18} aria-hidden />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export default function Sidebar() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const bottomNav = [
    { href: "/", label: "ホーム", icon: Home },
    { href: "/analyze", label: "ニュース", icon: FileSearch },
    { href: "/review", label: "復習", icon: History },
    { href: "/library", label: "ライブラリ", icon: Library },
  ];
  const isBottomActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur md:hidden dark:border-slate-800 dark:bg-slate-950/90">
        <span className="text-base font-bold">NewsBrain</span>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? "メニューを閉じる" : "メニューを開く"}
            aria-expanded={open}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200"
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {/* スマホ用：画面下部固定ナビ（セーフエリア対応）。サイドバーは常時表示しない。 */}
      <nav
        aria-label="主要メニュー"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden dark:border-slate-800 dark:bg-slate-950/95"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <ul className="grid grid-cols-5">
          {bottomNav.map((item) => {
            const Icon = item.icon;
            const active = isBottomActive(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-16 flex-col items-center justify-center gap-1 py-2 text-xs font-medium ${
                    active
                      ? "text-slate-900 dark:text-slate-100"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  <Icon size={22} aria-hidden />
                  <span>{item.label}</span>
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-label="その他のメニュー"
              className="flex min-h-16 w-full flex-col items-center justify-center gap-1 py-2 text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              <Menu size={22} aria-hidden />
              <span>その他</span>
            </button>
          </li>
        </ul>
      </nav>

      <div
        className={
          open
            ? "fixed inset-0 z-40 md:hidden"
            : "fixed inset-0 z-40 md:hidden pointer-events-none"
        }
        aria-hidden={!open}
        inert={!open}
      >
        <div
          className={`absolute inset-0 bg-slate-900/50 transition-opacity duration-300 ease-out motion-reduce:transition-none ${
            open ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
          onClick={() => setOpen(false)}
          aria-hidden
        />
        <div
          className={`absolute left-0 top-0 h-full w-64 bg-white p-4 shadow-xl dark:bg-slate-950 transition-transform duration-300 ease-out motion-reduce:transition-none ${
            open ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="mb-4 text-base font-bold">NewsBrain</div>
          <NavLinks onNavigate={() => setOpen(false)} />
        </div>
      </div>

      <aside className="hidden h-screen w-60 shrink-0 flex-col gap-4 border-r border-slate-200 bg-white p-4 md:flex dark:border-slate-800 dark:bg-slate-950">
        <div className="px-1 text-lg font-bold">NewsBrain</div>
        <NavLinks />
      </aside>
    </>
  );
}
