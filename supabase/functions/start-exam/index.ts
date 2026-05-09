import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

interface StartReq {
  exam_type?: string;
  topic?: string | null;
  num_questions?: number;
  duration_seconds?: number;
}

// 3PL probability
function p3pl(theta: number, a: number, b: number, c: number) {
  return c + (1 - c) / (1 + Math.exp(-a * (theta - b)));
}

// Epsilon-greedy difficulty band selection from bandit_state
function pickDifficultyBands(
  bandit: Record<string, { n: number; reward: number }>,
  theta: number,
  count: number,
  epsilon = 0.2,
): number[] {
  // Map theta to a center difficulty band (1..5). theta in [-3, 3].
  const center = Math.max(1, Math.min(5, Math.round(3 + theta)));
  const bands = [center, Math.max(1, center - 1), Math.min(5, center + 1)];
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    if (Math.random() < epsilon) {
      out.push(1 + Math.floor(Math.random() * 5));
    } else {
      // Pick the band with highest expected reward (closer to 0.7 = ideal challenge)
      const scored = bands.map((b) => {
        const s = bandit[String(b)] ?? { n: 0, reward: 0.5 };
        // Reward is "challenge fitness": closer to 0.7 accuracy is better
        const fitness = 1 - Math.abs(0.7 - s.reward);
        return { band: b, fitness, n: s.n };
      });
      scored.sort((a, b) => b.fitness - a.fitness);
      out.push(scored[0].band);
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userData } = await userClient.auth.getUser();
    const user = userData.user;
    if (!user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body: StartReq = await req.json().catch(() => ({}));
    const exam_type = body.exam_type ?? "general";
    const topic = body.topic ?? null;
    const num_questions = Math.min(50, Math.max(5, body.num_questions ?? 10));
    const duration_seconds = Math.min(3600, Math.max(60, body.duration_seconds ?? 600));

    // Get/create skill profile
    let { data: skill } = await supabase
      .from("user_skill_profile")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!skill) {
      const { data: created } = await supabase
        .from("user_skill_profile")
        .insert({ user_id: user.id })
        .select()
        .single();
      skill = created;
    }

    const theta = topic && skill?.topic_mastery?.[topic]?.theta != null
      ? Number(skill.topic_mastery[topic].theta)
      : Number(skill?.theta ?? 0);
    const bandit = (skill?.bandit_state ?? {}) as Record<string, { n: number; reward: number }>;

    // Pick difficulty bands using epsilon-greedy bandit
    const bands = pickDifficultyBands(bandit, theta, num_questions);

    // For each band, fetch a random approved question close to theta
    // Bulk-fetch a candidate pool per distinct band, then sample.
    const distinctBands = [...new Set(bands)];
    const candidatesByBand: Record<number, any[]> = {};

    for (const band of distinctBands) {
      let q = supabase
        .from("question_bank")
        .select("id, exam_type, topic, subtopic, difficulty, question, options, correct_index, irt_a, irt_b, irt_c")
        .eq("approved", true)
        .eq("difficulty", band)
        .limit(60);
      if (exam_type !== "general") q = q.eq("exam_type", exam_type);
      if (topic) q = q.eq("topic", topic);
      const { data: rows } = await q;
      candidatesByBand[band] = (rows ?? []).slice().sort(
        (a, b) => Math.abs(Number(a.irt_b) - theta) - Math.abs(Number(b.irt_b) - theta),
      );
    }

    // Fallback: if a band has no candidates, broaden to any difficulty
    const seen = new Set<string>();
    const picks: any[] = [];
    for (const band of bands) {
      const pool = candidatesByBand[band]?.filter((q) => !seen.has(q.id)) ?? [];
      if (pool.length > 0) {
        // Take from top-half of theta-sorted pool with light randomness
        const top = pool.slice(0, Math.min(20, pool.length));
        const pick = top[Math.floor(Math.random() * top.length)];
        seen.add(pick.id);
        picks.push(pick);
      }
    }

    // If we still don't have enough, top up from any approved question
    if (picks.length < num_questions) {
      let q = supabase
        .from("question_bank")
        .select("id, exam_type, topic, subtopic, difficulty, question, options, correct_index, irt_a, irt_b, irt_c")
        .eq("approved", true)
        .limit(100);
      if (topic) q = q.eq("topic", topic);
      const { data: extra } = await q;
      for (const row of extra ?? []) {
        if (picks.length >= num_questions) break;
        if (!seen.has(row.id)) {
          seen.add(row.id);
          picks.push(row);
        }
      }
    }

    const finalPicks = picks.slice(0, num_questions);

    if (finalPicks.length === 0) {
      return new Response(JSON.stringify({ error: "No questions available for this filter." }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Create attempt
    const { data: attempt, error: attemptErr } = await supabase
      .from("exam_attempts")
      .insert({
        user_id: user.id,
        exam_type,
        topic,
        num_questions: finalPicks.length,
        duration_seconds,
        total: finalPicks.length,
        theta,
      })
      .select()
      .single();
    if (attemptErr) throw attemptErr;

    // Strip correct_index before returning
    const safeQuestions = finalPicks.map((q) => ({
      id: q.id,
      topic: q.topic,
      subtopic: q.subtopic,
      difficulty: q.difficulty,
      question: q.question,
      options: q.options,
    }));

    return new Response(
      JSON.stringify({ attempt, questions: safeQuestions }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    console.error("start-exam error", e);
    const msg = e instanceof Error ? e.message : "Unknown error";
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
