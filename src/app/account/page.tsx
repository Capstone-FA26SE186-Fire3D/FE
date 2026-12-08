"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LoadingBlock } from "@/components/ui/spinner";
import { routes } from "@/configs/routes";
import { useAuthSession } from "@/features/auth/auth-session";
import { AccountProfile } from "@/features/account/components/account-profile";
import { PublicOpsScope } from "@/features/account/components/public-ops-scope";
import { SiteHeader } from "@/layouts/site-header";

export default function AccountPage() {
  const router = useRouter();
  const { ready, user } = useAuthSession();
  const opensWorkspace = ready && user?.role === 1;

  useEffect(() => {
    if (opensWorkspace) router.replace(routes.workspaceAccount);
  }, [opensWorkspace, router]);

  if (!ready || opensWorkspace) return <main className="page-main"><LoadingBlock label="Đang mở tài khoản…" /></main>;

  return <div className="site-shell"><SiteHeader /><main className="page-main"><PublicOpsScope><AccountProfile /></PublicOpsScope></main></div>;
}
