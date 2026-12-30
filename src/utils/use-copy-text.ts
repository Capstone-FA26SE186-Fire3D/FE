"use client";

import { useEffect, useRef, useState } from "react";

/** A clipboard result belongs only to the latest attempt and the value actually copied. */
export function useCopyText(value: string | null | undefined) {
  const [result, setResult] = useState<{ value: string; copied: boolean } | null>(null);
  const attempt = useRef(0);
  useEffect(() => () => { attempt.current++; }, [value]);
  useEffect(() => {
    if (!result?.copied) return;
    const timer = window.setTimeout(() => setResult(null), 1500);
    return () => window.clearTimeout(timer);
  }, [result]);
  async function copy() {
    if (!value) return;
    const id = ++attempt.current;
    setResult(null);
    try {
      await navigator.clipboard.writeText(value);
      if (id === attempt.current) setResult({ value, copied: true });
    } catch {
      if (id === attempt.current) setResult({ value, copied: false });
    }
  }
  return {
    copy,
    copied: result?.value === value && !!result?.copied,
    failed: result?.value === value && result?.copied === false,
  };
}
