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
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200"
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <div className="absolute left-0 top-0 h-full w-64 bg-white p-4 shadow-xl dark:bg-slate-950">
            <div className="mb-4 text-base font-bold">NewsBrain</div>
            <NavLinks onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <aside className="hidden h-screen w-60 shrink-0 flex-col gap-4 border-r border-slate-200 bg-white p-4 md:flex dark:border-slate-800 dark:bg-slate-950">
        <div className="px-1 text-lg font-bold">NewsBrain</div>
        <NavLinks />
      </aside>
    </>
  );
}
