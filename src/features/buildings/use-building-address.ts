"use client";
import { useAsyncData } from "@/api/use-async-data";
import { buildingsApi } from "./api";
import { buildingAddress } from "./building-address";
import type { BuildingLocationInput } from "./types";

export function useBuildingAddress(accessToken: string, location: BuildingLocationInput | null | undefined) {
  const provinces = useAsyncData(`address-read:${accessToken}`, (signal) => buildingsApi.provinces(accessToken, signal), Boolean(accessToken && location?.provinceCode), { keepPrevious: false });
  const wards = useAsyncData(`ward-read:${accessToken}:${location?.provinceCode}`, (signal) => buildingsApi.wards(accessToken, location?.provinceCode ?? "", signal), Boolean(accessToken && location?.provinceCode && location.wardCode), { keepPrevious: false });
  return buildingAddress(location, provinces.data, wards.data);
}
