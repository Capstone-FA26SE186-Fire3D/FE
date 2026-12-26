"use client";

import { Building2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAsyncData } from "@/api/use-async-data";
import { useAuthSession } from "@/features/auth/auth-session";
import { cn } from "@/utils/cn";
import { loadModelPicture, type PicturePlace } from "./load-picture";
import "./model-picture.css";

/**
 * Small picture of the processed IFC model, drawn in the browser once it scrolls into view. `name` identifies what
 * `locate` answers. Without a usable model it stays a plain building symbol: no stand-in picture is shown as if real.
 */
export function ModelPicture({ name, locate, className }: { name: string; locate: (signal: AbortSignal) => Promise<PicturePlace | null>; className?: string }) {
  const { accessToken, user } = useAuthSession();
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    if (!box.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setSeen(true);
      observer.disconnect();
    }, { rootMargin: "120px" });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const picture = useAsyncData(`model-picture:${user?.id}:${name}`, async (signal) => {
    const place = await locate(signal);
    return place && accessToken && user ? loadModelPicture(accessToken, user.id, place) : null;
  }, seen && Boolean(accessToken && user), { keepPrevious: false });

  const waiting = !seen || picture.loading;
  return <span ref={box} className={cn("mdl-picture", className)} data-state={picture.data ? "ready" : waiting ? "loading" : "none"} data-testid="model-picture">
    {picture.data
      // eslint-disable-next-line @next/next/no-img-element -- drawn in this browser, nothing to optimize
      ? <img src={picture.data} alt="" width={480} height={320} />
      : <Building2 size={28} strokeWidth={1.25} aria-hidden="true" />}
  </span>;
}
