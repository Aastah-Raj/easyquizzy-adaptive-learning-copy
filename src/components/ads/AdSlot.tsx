import { useAdsSettings } from "@/hooks/useAdsSettings";
import { ExternalLink, Sparkles } from "lucide-react";

/**
 * Home feed banner slot. Renders only when ads are enabled for the user's tier.
 */
export function HomeAdSlot() {
  const { ads_enabled, loading } = useAdsSettings();
  if (loading || !ads_enabled) return null;
  return (
    <section className="mt-6">
      <a
        href="https://lovable.dev"
        target="_blank"
        rel="noopener noreferrer sponsored"
        className="flex items-center justify-between rounded-2xl border border-dashed border-primary/30 bg-primary/5 p-4 text-left shadow-soft transition-colors hover:border-primary/60"
      >
        <div className="flex items-center gap-3">
          <Sparkles className="h-5 w-5 text-primary" />
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
              Sponsored
            </div>
            <div className="mt-0.5 text-sm font-semibold">Upgrade your prep — try featured tools</div>
          </div>
        </div>
        <ExternalLink className="h-4 w-4 text-muted-foreground" />
      </a>
    </section>
  );
}

/**
 * Exam results affiliate card. Renders only when affiliates are enabled for the user's tier.
 */
export function ResultsAffiliateSlot() {
  const { affiliates_enabled, loading } = useAdsSettings();
  if (loading || !affiliates_enabled) return null;
  return (
    <section className="px-5 pt-6">
      <a
        href="https://lovable.dev/pricing"
        target="_blank"
        rel="noopener noreferrer sponsored"
        className="block rounded-2xl border border-dashed border-accent/40 bg-accent/5 p-4 shadow-soft transition-colors hover:border-accent"
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-accent">Recommended</div>
            <div className="mt-1 font-semibold">Boost your score with premium prep books</div>
            <div className="text-xs text-muted-foreground">Curated affiliate picks for your weak topics</div>
          </div>
          <ExternalLink className="h-4 w-4 text-muted-foreground" />
        </div>
      </a>
    </section>
  );
}
