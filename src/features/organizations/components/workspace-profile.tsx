"use client";

import { LogOut } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { routes } from "@/configs/routes";
import { AccountProfile } from "@/features/account/components/account-profile";
import { useAuthSession } from "@/features/auth/auth-session";
import { OrganizationProfile } from "./organization-profile";

export function WorkspaceProfile() {
  const { user, logout } = useAuthSession();
  const params = useSearchParams();
  const activeTab = params.get("tab") === "account" ? "account" : "organization";

  if (user?.role !== 1) {
    return <Alert tone="danger" title="Không có quyền truy cập">Hồ sơ tổ chức dành cho tài khoản tổ chức. <Link href={routes.account}>Mở tài khoản của bạn</Link></Alert>;
  }

  return (
    <div className="org-profile">
      <PageHeader eyebrow="Quản lý" title="Hồ sơ tổ chức" breadcrumbs={[{ label: "Hồ sơ tổ chức" }]} />
      <Tabs value={activeTab} activationMode="manual" onValueChange={(tab) => {
        window.history.pushState(null, "", tab === "account" ? routes.workspaceAccount : routes.workspaceProfile);
      }}>
        <TabsList aria-label="Hồ sơ">
          <TabsTrigger value="organization">Hồ sơ tổ chức</TabsTrigger>
          <TabsTrigger value="account">Chi tiết tài khoản</TabsTrigger>
        </TabsList>
        <TabsContent value="organization"><OrganizationProfile /></TabsContent>
        <TabsContent value="account"><AccountProfile embedded /></TabsContent>
      </Tabs>
      <div className="mt-4">
        <Button variant="secondary" onClick={() => void logout()}><LogOut size={16} aria-hidden="true" />Đăng xuất</Button>
      </div>
    </div>
  );
}
