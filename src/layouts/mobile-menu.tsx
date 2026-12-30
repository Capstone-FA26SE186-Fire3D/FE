"use client";

import Link from "next/link";
import { Menu } from "lucide-react";
import { useEffect, useRef } from "react";
import { routes } from "@/configs/routes";
import styles from "./navigation.module.css";

export function MobileMenu({ links, accountHref }: { links: { href: string; label: string }[]; accountHref?: string }) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    const closeOutside = (event: Event) => {
      const menu = details.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, []);
  return <details ref={details} className={styles.mobile} onKeyDown={event => {
    if (event.key === "Escape" && details.current) { details.current.open = false; summary.current?.focus(); }
  }}>
    <summary ref={summary} aria-label="Mở menu điều hướng"><Menu size={22} /></summary>
    <nav aria-label="Điều hướng trên điện thoại" className={styles.panel}>
      {[...links.filter((link) => link.href !== routes.download), { href: routes.download, label: "Cách cài ứng dụng" }].map(link => <Link key={link.href} href={link.href} onClick={() => { if (details.current) details.current.open = false; }}>{link.label}</Link>)}
      <Link href={accountHref ?? "/login"} onClick={() => { if (details.current) details.current.open = false; }}>{accountHref ? "Tài khoản" : "Đăng nhập"}</Link>
    </nav>
  </details>;
}
