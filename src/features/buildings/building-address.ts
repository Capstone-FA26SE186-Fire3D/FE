import type { AddressCatalog, BuildingLocationInput } from "./types";

/** Modern codes take precedence; historic districts are never presented as current wards. */
export function buildingAddress(location: BuildingLocationInput | null | undefined, provinces?: AddressCatalog, wards?: AddressCatalog): string {
  if (!location) return "";
  if (!location.provinceCode && !location.wardCode) return [location.address, location.district, location.city].filter(Boolean).join(", ");
  const province = provinces?.items.find((item) => item.code === location.provinceCode)?.name;
  const ward = wards?.items.find((item) => item.code === location.wardCode && item.provinceCode === location.provinceCode)?.name;
  return [location.address, ward || (location.wardCode ? `Mã phường / xã ${location.wardCode}` : null), province || (location.provinceCode ? `Mã tỉnh ${location.provinceCode}` : null)].filter(Boolean).join(", ");
}
