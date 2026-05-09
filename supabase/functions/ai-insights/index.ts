import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TOOLS = [
  { name: "kpi_overview", description: "Top-line product KPIs: total users, attempts, questions, XP awarded, DAU today, weekly active.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "kpi_dau", description: "Daily active users (anyone who earned XP) per day.", parameters: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 90, default: 14 } }, additionalProperties: false } },
  { name: "kpi_exam_topics", description: "Exam attempts grouped by topic with avg accuracy and score.", parameters: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 365, default: 30 } }, additionalProperties: false } },
  { name: "kpi_top_users", description: "Top users by XP with level, league, streak.", parameters: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 50, default: 10 } }, additionalProperties: false } },
  { name: "kpi_bank_coverage", description: "Question bank coverage by topic and difficulty.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "kpi_gk_engagement", description: "Daily GK quiz attempts and avg score per day.", parameters: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 90, default: 14 } }, additionalProperties: false } },
];

async function runKpi(admin: any, name: string, args: any) {
  const params: any = {};
  if (name === "kpi_dau") params._days = args.days ?? 14;
  if (name === "kpi_exam_topics") params._days = args.days ?? 30;
  if (name === "kpi_top_users") params._limit = args.limit ?? 10;
  if (name === "kpi_gk_engagement") params._days = args.days ?? 14;
  const { data, error } = await admin.rpc(name, params);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data ?? [];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;
    const auth = req.headers.get("Authorization") ?? "";

    const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: ures } = await userClient.auth.getUser();
    if (!ures?.user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const { data: roleRow } = await admin.from("user_roles").select("role").eq("user_id", ures.user.id).eq("role", "admin").maybeSingle();
    if (!roleRow) return new Response(JSON.stringify({ error: "Forbidden — admin only" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const body = await req.json();
    const messages: any[] = body.messages ?? [];
    const model = String(body.model ?? "google/gemini-3-flash-preview");

    const system = `You are an analytics co-pilot for the EasyQuizzy admin dashboard.
You have ONLY these read-only tools to query the product database. You CANNOT write or run raw SQL.
Plan: pick the right tool(s), call them, then summarize findings in plain English with concrete numbers.
When a chart is helpful, also output a chart spec by calling render_chart.
Be terse and insight-driven, not verbose.`;

    const tools = [
      ...TOOLS.map(t => ({ type: "function", function: t })),
      {
        type: "function",
        function: {
          name: "render_chart",
          description: "Render a chart to the user. Use 'line' for time series, 'bar' for categorical comparisons.",
          parameters: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["line", "bar"] },
              title: { type: "string" },
              x_key: { type: "string", description: "Field name on the x-axis" },
              y_keys: { type: "array", items: { type: "string" }, description: "Numeric fields to plot" },
              data: { type: "array", items: { type: "object" } },
            },
            required: ["type", "title", "x_key", "y_keys", "data"],
            additionalProperties: false,
          },
        },
      },
    ];

    const charts: any[] = [];
    const convo: any[] = [{ role: "system", content: system }, ...messages];

    for (let step = 0; step < 5; step++) {
      const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: convo, tools, tool_choice: "auto" }),
      });
      if (!aiResp.ok) {
        const txt = await aiResp.text();
        if (aiResp.status === 429) return new Response(JSON.stringify({ error: "Rate limited" }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        if (aiResp.status === 402) return new Response(JSON.stringify({ error: "AI credits exhausted" }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        console.error("ai", aiResp.status, txt);
        return new Response(JSON.stringify({ error: "AI gateway error" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      const aiJson = await aiResp.json();
      const msg = aiJson.choices?.[0]?.message;
      const calls = msg?.tool_calls ?? [];

      if (!calls.length) {
        return new Response(JSON.stringify({ reply: msg?.content ?? "", charts }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      convo.push({ role: "assistant", content: msg.content ?? null, tool_calls: calls });

      for (const c of calls) {
        const fname = c.function?.name;
        const args = (() => { try { return JSON.parse(c.function?.arguments ?? "{}"); } catch { return {}; } })();
        let result: any;
        try {
          if (fname === "render_chart") {
            charts.push(args);
            result = { ok: true };
          } else if (TOOLS.find(t => t.name === fname)) {
            result = await runKpi(admin, fname, args);
          } else {
            result = { error: `Unknown tool ${fname}` };
          }
        } catch (e) {
          result = { error: e instanceof Error ? e.message : "tool error" };
        }
        convo.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(result).slice(0, 8000) });
      }
    }

    return new Response(JSON.stringify({ reply: "I couldn't reach a conclusion within the step limit.", charts }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("ai-insights", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
