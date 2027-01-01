"use client";

import { Gauge } from "lucide-react";
import { useAsyncData } from "@/api/use-async-data";
import { useUrlParams } from "@/api/use-url-params";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { organizationsApi } from "@/features/organizations/api";
import { billingErrorText } from "../errors";
import { AiQuotaView } from "./ai-quota-view";
import "../billing.css";

/** PlatformAdmin read of one organization's prepaid AI quota (balance, grants, usage). Read-only: top-up is bought by the organization. */
export function AdminQuotaSection({ accessToken }: { accessToken: string }) {
  const { get, setParams } = useUrlParams();
  const organizationId = get("org");
  const organizations = useAsyncData("commerce:orgs", (signal) => organizationsApi.list(accessToken, { page: 1, pageSize: 100 }, signal));
  const items = organizations.data?.items ?? [];

  return <div className="ops-stack">
    <p className="bill-muted">Xem số dư token, lịch sử cấp và các yêu cầu AI của tổ chức. Trang này chỉ cho phép tra cứu.</p>
    {organizations.error !== undefined && <Alert tone="danger" title="Không tải được danh sách tổ chức" action={<Button size="sm" variant="secondary" className="mt-3" onClick={organizations.reload}>Thử lại</Button>}>{billingErrorText(organizations.error)}</Alert>}
    <Field label="Tổ chức" className="bill-toolbar-pick">{(p) => <Combobox {...p} aria-label="Tổ chức" value={organizationId} onChange={(value) => setParams({ org: value })} options={items.map((item) => ({ value: item.id, label: item.name }))} placeholder="Chọn tổ chức" searchPlaceholder="Tìm tổ chức" groupLabel="Tổ chức" loading={organizations.loading && !organizations.data} clearable />}</Field>
    {!organizationId && <EmptyState icon={Gauge} title="Chọn một tổ chức" description="Số dư token, lịch sử cấp và yêu cầu AI của tổ chức sẽ hiện ở đây." />}
    {organizationId && <AiQuotaView key={organizationId} accessToken={accessToken} organizationId={organizationId} />}
  </div>;
}
