import { redirect } from "next/navigation";
import { routes } from "@/configs/routes";
import { CommerceAdmin } from "@/features/billing/components/commerce-admin";

export const metadata = { title: "Thương mại" };

export default async function CommercePage({ searchParams }: PageProps<"/admin/commerce">) {
  if ((await searchParams).tab === "building-categories") redirect(routes.adminBuildingCategories);
  return <CommerceAdmin />;
}
