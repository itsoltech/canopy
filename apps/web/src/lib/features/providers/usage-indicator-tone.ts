import type { UsageTone } from "@canopy/domain/sidebar-usage";

export const usageIndicatorTone: Record<UsageTone, string> = {
  neutral: "text-zinc-500 dark:text-zinc-400",
  warning: "text-amber-600 dark:text-amber-400",
  danger: "text-rose-600 dark:text-rose-400",
  extra: "text-violet-600 dark:text-violet-400",
};
