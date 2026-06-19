import { useAdsSettings } from "@/hooks/useAdsSettings";
import { useRecommendations, type Recommendation, type RecommendationKind } from "@/hooks/useRecommendations";
import { ExternalLink, BookOpen, Sparkles, GraduationCap, Tag } from "lucide-react";

const ICONS: Record<RecommendationKind, typeof BookOpen> = {
  book: BookOpen,
  course: GraduationCap,
  affiliate: Tag,
  ad: Sparkles,
};

const KIND_LABEL: Record<RecommendationKind, string> = {
  book: "Recommended book",
  course: "Recommended course",
  affiliate: "Partner offer",
  ad: "Sponsored",
};

function formatPrice(cents: number | null, currency: string | null) {
  if (!cents || cents <= 0) return null;
  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : "₹";
  return `${sym}${(cents / 100).toFixed(0)}`;
}

function RecCard({ item }: { item: Recommendation }) {
  const Icon = ICONS[item.kind] ?? Sparkles;
  const price = formatPrice(item.price_cents, item.currency);
  const accent = item.kind === "ad" ? "primary" : "accent";
  return (
    <a
      href={item.target_url}
      target={item.target_url.startsWith("/") ? "_self" : "_blank"}
      rel="noopener noreferrer sponsored"
      className={`flex items-start gap-3 rounded-2xl border border-dashed bg-card p-4 shadow-soft transition-colors hover:border-${accent} ${accent === "primary" ? "border-primary/30 bg-primary/5" : "border-accent/40 bg-accent/5"}`}
    >
      {item.image_url ? (
        <img src={item.image_url} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
      ) : (
        <div className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-lg ${accent === "primary" ? "bg-primary/15 text-primary" : "bg-accent/15 text-accent"}`}>
          <Icon className="h-6 w-6" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className={`text-xs font-semibold uppercase tracking-wider ${accent === "primary" ? "text-primary" : "text-accent"}`}>
          {KIND_LABEL[item.kind]}
        </div>
        <div className="mt-0.5 truncate text-sm font-semibold">{item.title}</div>
        {item.description && (
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.description}</p>
        )}
        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
          {item.vendor && <span>{item.vendor}</span>}
          {price && <span className="font-semibold text-foreground">{price}</span>}
        </div>
      </div>
      <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
    </a>
  );
}

/**
 * Home feed: shows targeted ads. Only renders when admin has enabled
 * ads for the user's tier and the recommender returns matches.
 */
export function HomeAdSlot() {
  const { ads_enabled, loading: settingsLoading } = useAdsSettings();
  const { items, loading } = useRecommendations("ad", 2);
  if (settingsLoading || !ads_enabled || loading || items.length === 0) return null;
  return (
    <section className="mt-6 grid gap-2">
      {items.map((it) => <RecCard key={it.id} item={it} />)}
    </section>
  );
}

/**
 * Exam results: shows books, courses and affiliate offers personalized
 * to the user's recent topic weaknesses and cohort.
 */
export function ResultsAffiliateSlot() {
  const { affiliates_enabled, loading: settingsLoading } = useAdsSettings();
  const { items, loading } = useRecommendations(undefined, 3);
  if (settingsLoading || !affiliates_enabled || loading) return null;
  const filtered = items.filter((i) => i.kind !== "ad");
  if (filtered.length === 0) return null;
  return (
    <section className="px-5 pt-6">
      <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Picked for you</h2>
      <div className="grid gap-2">
        {filtered.map((it) => <RecCard key={it.id} item={it} />)}
      </div>
    </section>
  );
}
