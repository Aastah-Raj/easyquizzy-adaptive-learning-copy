import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Unauthorized" }, 401);

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } },
    );
    const { data: ud } = await userClient.auth.getUser();
    const user = ud?.user;
    if (!user) return json({ error: "Unauthorized" }, 401);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const topic = String(body.topic ?? "general").toLowerCase();
    const difficulty = Math.min(5, Math.max(1, Number(body.difficulty ?? 3)));
    const numQuestions = Math.min(10, Math.max(3, Number(body.num_questions ?? 5)));

    // Try to join an existing waiting room (not your own)
    const { data: open } = await admin
      .from("match_rooms")
      .select("*")
      .eq("status", "waiting")
      .eq("topic", topic)
      .eq("difficulty", difficulty)
      .neq("host_id", user.id)
      .order("created_at", { ascending: true })
      .limit(1);

    if (open && open.length > 0) {
      const room = open[0];
      const { data: updated, error } = await admin
        .from("match_rooms")
        .update({
          opponent_id: user.id,
          status: "active",
          started_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", room.id)
        .eq("status", "waiting")
        .is("opponent_id", null)
        .select()
        .single();
      if (!error && updated) return json({ room: updated, role: "opponent" });
    }

    // Else create new waiting room with pre-loaded questions
    // Map UI topic codes to bank topic names (case-insensitive)
    const topicMap: Record<string, string> = {
      math: "Math", english: "English", gk: "GK",
      science: "Science", reasoning: "Reasoning", cs: "Computer Science",
    };
    const bankTopic = topicMap[topic] ?? topic;

    let { data: qs } = await admin
      .from("question_bank")
      .select("id")
      .ilike("topic", bankTopic)
      .eq("approved", true)
      .gte("difficulty", Math.max(1, difficulty - 1))
      .lte("difficulty", Math.min(5, difficulty + 1))
      .limit(50);
    let ids = (qs ?? []).map((q) => q.id);

    // Fallback: widen to any difficulty for this topic
    if (ids.length < numQuestions) {
      const { data: qs2 } = await admin
        .from("question_bank")
        .select("id")
        .ilike("topic", bankTopic)
        .eq("approved", true)
        .limit(100);
      ids = (qs2 ?? []).map((q) => q.id);
    }

    // shuffle and pick
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    const picked = ids.slice(0, numQuestions);
    if (picked.length < numQuestions) {
      return json({ error: `Not enough questions for topic '${topic}' (have ${picked.length}, need ${numQuestions})` }, 400);
    }


    const { data: created, error: cErr } = await admin
      .from("match_rooms")
      .insert({
        host_id: user.id,
        topic,
        difficulty,
        num_questions: numQuestions,
        question_ids: picked,
      })
      .select()
      .single();
    if (cErr) throw cErr;
    return json({ room: created, role: "host" });
  } catch (e) {
    console.error("mp-matchmake", e);
    return json({ error: e instanceof Error ? e.message : "Unknown" }, 500);
  }
});

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
