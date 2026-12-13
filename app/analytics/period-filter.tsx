"use client";

// The page-wide period control, in a toolbar that stays under the nav while
// the page scrolls. While the next period loads, the current view stays in
// place, dimmed, instead of flashing to a skeleton.

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DEFAULT_PERIOD, PERIODS, type PeriodKey } from "@/lib/query/period";
import { Segmented } from "../components/ui-client";

export function PeriodFilter({
  current,
  range,
  actions,
  children,
}: {
  current: PeriodKey;
  range?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [target, setTarget] = useState(current);
  const shown = pending ? target : current;

  return (
    <>
      <div className="sticky top-14 z-30 -mx-4 mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-hairline bg-canvas/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6">
        <Segmented
          label="Period"
          value={shown}
          onChange={(k) => {
            if (k === current) return;
            setTarget(k);
            startTransition(() =>
              router.push(k === DEFAULT_PERIOD ? "/analytics" : `/analytics?period=${k}`, { scroll: false }),
            );
          }}
          options={(Object.keys(PERIODS) as PeriodKey[]).map((k) => ({ key: k, label: PERIODS[k].label }))}
        />
        <span aria-live="polite" className="min-w-0 flex-1 text-[12.5px] text-muted">
          {pending ? "Loading…" : range}
        </span>
        {actions}
      </div>
      <div aria-busy={pending} className={`transition-opacity duration-150 ${pending ? "opacity-50" : ""}`}>
        {children}
      </div>
    </>
  );
}
