"use client";

import { Gamepad2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ScenarioVersionDetail } from "../version-types";
import type { Verified } from "./load";

const Preview = dynamic(() => import("./preview").then(m => m.Preview), { ssr: false, loading: () => <span role="status">Đang mở bản thử…</span> });
export function PreviewButton({ accessToken, version, label = "Chơi thử 2D", primary = false, openOnMount = false, verified, disabled }: {
  accessToken: string; version: ScenarioVersionDetail; label?: string; primary?: boolean; openOnMount?: boolean;
  verified?: Verified; disabled?: boolean;
}) {
  const [visible, setVisible] = useState(openOnMount);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <Button ref={trigger} type="button" variant={primary ? "primary" : "secondary"} disabled={disabled} onClick={() => { performance.mark("preview-open"); setVisible(true); }}><Gamepad2 size={17} aria-hidden="true" />{label}</Button>
    {visible && <Preview key={version.id + version.scenarioHash} version={version} verified={verified} accessToken={accessToken} close={() => {
      setVisible(false);
      requestAnimationFrame(() => trigger.current?.focus());
    }} />}
  </>;
}
