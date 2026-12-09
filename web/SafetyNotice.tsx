import { ShieldAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { safetyHeadline, type SafetyItem } from "../shared/safety";

/** 首页那行小字旁边：有要紧的安全问题才出现一句，点开去「安全」里一键弄好；都安全就什么都不显示。 */
export function SafetyNotice(props: { readonly onOpen: () => void }) {
  const [headline, setHeadline] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void fetch("/api/safety")
      .then((r) => r.json() as Promise<{ items?: SafetyItem[] }>)
      .then((d) => {
        if (alive && d.items) setHeadline(safetyHeadline(d.items));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!headline) return null;
  return (
    <button className="press inline-flex items-center gap-1 text-warn hover:underline" onClick={props.onOpen} type="button">
      <ShieldAlertIcon className="size-3.5" />
      {`${headline}，去弄好`}
    </button>
  );
}
