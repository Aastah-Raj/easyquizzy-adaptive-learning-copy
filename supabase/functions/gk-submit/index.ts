import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const auth = req.headers.get("Authorization") ?? "";
    const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: ures } = await userClient.auth.getUser();
    const user = ures?.user;
    if (!user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const body = await req.json();
    const setId = String(body.set_id);
    const answers: { question_id: string; selected_index: number }[] = body.answers ?? [];

    const { data: set } = await admin.from("daily_gk_sets").select("*").eq("id", setId).maybeSingle();
    if (!set) return new Response(JSON.stringify({ error: "Set not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const { data: qs } = await admin.from("gk_questions").select("id, correct_index").in("id", set.question_ids as string[]);
    const correctMap = new Map((qs ?? []).map(q => [q.id, q.correct_index]));

    let score = 0;
    const detail = answers.map(a => {
      const correct = correctMap.get(a.question_id);
      const ok = correct === a.selected_index;
      if (ok) score++;
      return { ...a, correct, is_correct: ok };
    });

    const total = (set.question_ids as string[]).length;
    const { error: insErr } = await admin.from("gk_attempts").upsert({
      user_id: user.id, set_id: setId, score, total, answers: detail,
    }, { onConflict: "user_id,set_id" });
    if (insErr) console.error("gk_attempts upsert", insErr);

    // Award XP: 5 per correct + 20 daily completion bonus
    const xp = score * 5 + (answers.length === total ? 20 : 0);
    await admin.rpc("award_xp", { _user_id: user.id, _amount: xp, _reason: "daily_gk" });

    return new Response(JSON.stringify({ ok: true, score, total, xp_earned: xp, detail }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("gk-submit", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
