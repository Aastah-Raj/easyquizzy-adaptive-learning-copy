import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

async function sha256(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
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
    const user = ures?.user;
    if (!user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const { data: roleRow } = await admin.from("user_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle();
    if (!roleRow) return new Response(JSON.stringify({ error: "Forbidden — admin only" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const body = await req.json();
    const exam_type = String(body.exam_type ?? "general").toLowerCase();
    const topic = String(body.topic ?? "general").toLowerCase();
    const difficulty = Math.min(5, Math.max(1, Number(body.difficulty ?? 3)));
    const count = Math.min(20, Math.max(1, Number(body.count ?? 5)));
    const model = String(body.model ?? "google/gemini-3-flash-preview");
    const insertToBank = Boolean(body.insert ?? true);
    const bloom = String(body.bloom_level ?? "understand");

    const cacheKey = await sha256(JSON.stringify({ exam_type, topic, difficulty, count, model, bloom }));

    // Cache hit
    const { data: cached } = await admin.from("ai_generation_cache").select("*").eq("cache_key", cacheKey).maybeSingle();
    let questions: any[] | null = null;
    let cacheHit = false;

    if (cached) {
      questions = cached.payload?.questions ?? [];
      cacheHit = true;
      await admin.from("ai_generation_cache").update({ hits: cached.hits + 1, last_used_at: new Date().toISOString() }).eq("id", cached.id);
    } else {
      const sys = `You are an expert exam-question writer. Generate high-quality MCQs with 4 options each, exactly one correct answer, and a concise explanation. Calibrate difficulty 1 (easiest) to 5 (hardest).`;
      const user_prompt = `Generate ${count} MCQs.
exam_type: ${exam_type}
topic: ${topic}
difficulty: ${difficulty}
bloom_level: ${bloom}
Return via the tool call.`;

      const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: sys },
            { role: "user", content: user_prompt },
          ],
          tools: [{
            type: "function",
            function: {
              name: "emit_questions",
              description: "Emit generated MCQs",
              parameters: {
                type: "object",
                properties: {
                  questions: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        question: { type: "string" },
                        options: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
                        correct_index: { type: "integer", minimum: 0, maximum: 3 },
                        explanation: { type: "string" },
                        subtopic: { type: "string" },
                        skill: { type: "string" },
                      },
                      required: ["question", "options", "correct_index", "explanation"],
                      additionalProperties: false,
                    },
                  },
                },
                required: ["questions"],
                additionalProperties: false,
              },
            },
          }],
          tool_choice: { type: "function", function: { name: "emit_questions" } },
        }),
      });

      if (!aiResp.ok) {
        const errText = await aiResp.text();
        if (aiResp.status === 429) return new Response(JSON.stringify({ error: "Rate limited, try again shortly." }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        if (aiResp.status === 402) return new Response(JSON.stringify({ error: "AI credits exhausted. Add funds in Settings → Workspace → Usage." }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        console.error("AI error", aiResp.status, errText);
        return new Response(JSON.stringify({ error: "AI gateway error" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      const aiJson = await aiResp.json();
      const toolCall = aiJson.choices?.[0]?.message?.tool_calls?.[0];
      const args = toolCall ? JSON.parse(toolCall.function.arguments) : null;
      questions = args?.questions ?? [];

      await admin.from("ai_generation_cache").insert({
        cache_key: cacheKey, exam_type, topic, difficulty, count, model,
        payload: { questions },
      });
    }

    let inserted = 0;
    if (insertToBank && questions && questions.length) {
      const rows = questions.map((q: any) => ({
        exam_type, topic,
        subtopic: q.subtopic ?? null,
        skill: q.skill ?? null,
        bloom_level: bloom,
        difficulty,
        question: q.question,
        options: q.options,
        correct_index: q.correct_index,
        explanation: q.explanation,
        irt_a: 1.0,
        irt_b: (difficulty - 3) * 0.7,
        irt_c: 0.25,
        source: "ai-generated",
        approved: true,
      }));
      const { error: insErr, count: insCount } = await admin.from("question_bank").insert(rows, { count: "exact" });
      if (insErr) console.error("Insert error", insErr);
      else inserted = insCount ?? rows.length;
    }

    await admin.from("generation_jobs").insert({
      requested_by: user.id,
      params: { exam_type, topic, difficulty, count, model, bloom },
      status: "completed",
      cache_hit: cacheHit,
      inserted_count: inserted,
    });

    return new Response(JSON.stringify({ ok: true, cache_hit: cacheHit, count: questions?.length ?? 0, inserted, questions }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("generate-questions error", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
