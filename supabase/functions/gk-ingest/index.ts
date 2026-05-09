import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const FEEDS = [
  { url: "https://feeds.bbci.co.uk/news/world/rss.xml", category: "international" },
  { url: "https://www.thehindu.com/news/national/feeder/default.rss", category: "national" },
  { url: "https://www.thehindu.com/business/Economy/feeder/default.rss", category: "economy" },
  { url: "https://www.thehindu.com/sci-tech/feeder/default.rss", category: "science_tech" },
  { url: "https://www.thehindu.com/sport/feeder/default.rss", category: "sports" },
];

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function parseRss(xml: string) {
  const items: { title: string; link: string; description: string; pubDate: string }[] = [];
  const itemRe = /<item[\s\S]*?<\/item>/g;
  const matches = xml.match(itemRe) ?? [];
  for (const it of matches.slice(0, 10)) {
    const get = (tag: string) => {
      const m = it.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
      let v = m?.[1] ?? "";
      v = v.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").trim();
      return v;
    };
    items.push({ title: get("title"), link: get("link"), description: get("description"), pubDate: get("pubDate") });
  }
  return items;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    // Auth: admin or cron-scheduled (service-role bearer)
    const auth = req.headers.get("Authorization") ?? "";
    const isService = auth.includes(SERVICE_KEY);
    if (!isService) {
      const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: auth } },
      });
      const { data: ures } = await userClient.auth.getUser();
      if (!ures?.user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      const { data: roleRow } = await admin.from("user_roles").select("role").eq("user_id", ures.user.id).eq("role", "admin").maybeSingle();
      if (!roleRow) return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // 1. Fetch feeds
    const articles: { source: string; url: string; title: string; raw: string; category: string; pubDate: string }[] = [];
    for (const f of FEEDS) {
      try {
        const r = await fetch(f.url);
        if (!r.ok) continue;
        const xml = await r.text();
        for (const it of parseRss(xml)) {
          if (!it.title || !it.link) continue;
          articles.push({ source: new URL(f.url).hostname, url: it.link, title: it.title, raw: it.description, category: f.category, pubDate: it.pubDate });
        }
      } catch (e) { console.error("feed err", f.url, e); }
    }

    // 2. Dedup vs existing
    const newArticles: typeof articles = [];
    for (const a of articles) {
      const hash = await sha256(a.url);
      const { data: exists } = await admin.from("gk_articles").select("id").eq("content_hash", hash).maybeSingle();
      if (!exists) newArticles.push({ ...a, url: a.url } as any);
    }
    const toProcess = newArticles.slice(0, 15);
    if (!toProcess.length) {
      return new Response(JSON.stringify({ ok: true, inserted: 0, message: "no new articles" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // 3. Batch AI: summarize + 1 MCQ per article
    const sys = "You are a current-affairs editor. For each input article, write a 2-sentence neutral summary and craft ONE high-quality MCQ with 4 plausible options, exactly one correct, plus a short explanation. Return all results via the tool.";
    const userPrompt = "Articles:\n" + toProcess.map((a, i) => `[${i}] (${a.category}) ${a.title}\n${a.raw}`).join("\n\n");

    const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [{ role: "system", content: sys }, { role: "user", content: userPrompt }],
        tools: [{
          type: "function",
          function: {
            name: "emit_gk",
            description: "Emit summaries and MCQs",
            parameters: {
              type: "object",
              properties: {
                items: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      index: { type: "integer" },
                      summary: { type: "string" },
                      question: { type: "string" },
                      options: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
                      correct_index: { type: "integer", minimum: 0, maximum: 3 },
                      explanation: { type: "string" },
                      difficulty: { type: "integer", minimum: 1, maximum: 5 },
                    },
                    required: ["index", "summary", "question", "options", "correct_index", "explanation"],
                  },
                },
              },
              required: ["items"],
            },
          },
        }],
        tool_choice: { type: "function", function: { name: "emit_gk" } },
      }),
    });

    if (!aiResp.ok) {
      const t = await aiResp.text();
      console.error("ai err", aiResp.status, t);
      if (aiResp.status === 429) return new Response(JSON.stringify({ error: "Rate limited" }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      if (aiResp.status === 402) return new Response(JSON.stringify({ error: "AI credits exhausted" }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ error: "AI failure" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const aiJson = await aiResp.json();
    const args = JSON.parse(aiJson.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments ?? "{}");
    const items: any[] = args.items ?? [];

    // 4. Insert articles + questions
    const insertedQids: string[] = [];
    const cats = new Set<string>();
    for (const item of items) {
      const a = toProcess[item.index];
      if (!a) continue;
      const hash = await sha256(a.url);
      const { data: art, error: artErr } = await admin.from("gk_articles").insert({
        source: a.source, url: a.url, title: a.title, summary: item.summary,
        category: a.category, content_hash: hash,
        published_at: a.pubDate ? new Date(a.pubDate).toISOString() : null,
      }).select("id").single();
      if (artErr) { console.error("art ins", artErr); continue; }
      const { data: q, error: qErr } = await admin.from("gk_questions").insert({
        article_id: art.id, category: a.category,
        question: item.question, options: item.options,
        correct_index: item.correct_index, explanation: item.explanation,
        difficulty: item.difficulty ?? 2,
      }).select("id").single();
      if (qErr) { console.error("q ins", qErr); continue; }
      insertedQids.push(q.id);
      cats.add(a.category);
    }

    // 5. Build / append today's daily set
    const today = new Date().toISOString().slice(0, 10);
    const { data: existingSet } = await admin.from("daily_gk_sets").select("*").eq("set_date", today).maybeSingle();
    const brief = items.slice(0, 5).map((it, i) => `• ${toProcess[it.index]?.title}: ${it.summary}`).join("\n");

    if (existingSet) {
      const merged = Array.from(new Set([...(existingSet.question_ids as string[]), ...insertedQids]));
      const mergedCats = Array.from(new Set([...(existingSet.categories as string[]), ...cats]));
      await admin.from("daily_gk_sets").update({
        question_ids: merged, categories: mergedCats,
        brief: (existingSet.brief ? existingSet.brief + "\n" : "") + brief,
      }).eq("id", existingSet.id);
    } else {
      await admin.from("daily_gk_sets").insert({
        set_date: today, question_ids: insertedQids, categories: Array.from(cats), brief,
      });
    }

    return new Response(JSON.stringify({ ok: true, articles: toProcess.length, questions: insertedQids.length }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("gk-ingest", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
