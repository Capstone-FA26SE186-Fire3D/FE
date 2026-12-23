"use client";

import { Gamepad2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ScenarioVersionDetail } from "../version-types";

const Preview = dynamic(() => import("./preview").then(m => m.Preview), { ssr: false, loading: () => <span role="status">Đang mở bản thử…</span> });
export function PreviewButton({ accessToken, version }: { accessToken: string; version: ScenarioVersionDetail }) {
  const [visible, setVisible] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <Button type="button" variant="secondary" onClick={(e) => { performance.mark("preview-open"); trigger.current = e.currentTarget; setVisible(true); }}><Gamepad2 size={17} aria-hidden="true" />Chơi thử 2D</Button>
    {visible && <Preview key={version.id + version.scenarioHash} version={version} accessToken={accessToken} close={() => {
      setVisible(false);
      requestAnimationFrame(() => trigger.current?.focus());
    }} />}
  </>;
}
