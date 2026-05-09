import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

interface AnswerIn {
  question_id: string;
  selected_index: number | null;
  time_ms: number;
}
interface SubmitReq {
  attempt_id: string;
  answers: AnswerIn[];
}

function p3pl(theta: number, a: number, b: number, c: number) {
  return c + (1 - c) / (1 + Math.exp(-a * (theta - b)));
}

// One-step Newton-Raphson update of theta given items + responses
function updateTheta(
  prior: number,
  items: { a: number; b: number; c: number; u: number }[],
  steps = 8,
): number {
  let theta = prior;
  for (let s = 0; s < steps; s++) {
    let grad = 0;
    let info = 0.0001; // prior precision
    for (const it of items) {
      const p = p3pl(theta, it.a, it.b, it.c);
      const w = (p - it.c) / Math.max(1e-6, 1 - it.c); // P*
      // Derivative of log-likelihood (3PL): a*(P*-Q*)*(u - p)/p ... simplified:
      // We use logistic-like update for stability:
      grad += it.a * (it.u - p);
      info += it.a * it.a * p * (1 - p) * w;
    }
    theta += grad / info;
    if (theta > 4) theta = 4;
    if (theta < -4) theta = -4;
  }
  return Number(theta.toFixed(4));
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

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const body: SubmitReq = await req.json();
    if (!body?.attempt_id || !Array.isArray(body.answers)) {
      return new Response(JSON.stringify({ error: "Invalid body" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Verify attempt belongs to user and is in_progress
    const { data: attempt } = await supabase
      .from("exam_attempts")
      .select("*")
      .eq("id", body.attempt_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!attempt) {
      return new Response(JSON.stringify({ error: "Attempt not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (attempt.status === "submitted") {
      return new Response(JSON.stringify({ error: "Already submitted", attempt }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Fetch the answered questions with correct answers + IRT
    const qIds = body.answers.map((a) => a.question_id);
    const { data: qs } = await supabase
      .from("question_bank")
      .select("id, topic, difficulty, correct_index, irt_a, irt_b, irt_c, explanation, options, question")
      .in("id", qIds);
    const qMap = new Map(qs?.map((q) => [q.id, q]) ?? []);

    // Build response rows + IRT items
    const responseRows: any[] = [];
    const irtItems: { a: number; b: number; c: number; u: number }[] = [];
    const perTopic: Record<string, { items: typeof irtItems; correct: number; total: number }> = {};
    const perDifficulty: Record<number, { correct: number; total: number }> = {};
    let correctCount = 0;
    let totalTime = 0;

    for (const ans of body.answers) {
      const q = qMap.get(ans.question_id);
      if (!q) continue;
      const isCorrect = ans.selected_index === q.correct_index;
      if (isCorrect) correctCount++;
      totalTime += ans.time_ms || 0;

      responseRows.push({
        attempt_id: attempt.id,
        user_id: user.id,
        question_id: q.id,
        selected_index: ans.selected_index,
        is_correct: isCorrect,
        time_ms: ans.time_ms || 0,
        difficulty: q.difficulty,
      });

      const item = {
        a: Number(q.irt_a),
        b: Number(q.irt_b),
        c: Number(q.irt_c),
        u: isCorrect ? 1 : 0,
      };
      irtItems.push(item);

      const t = q.topic;
      perTopic[t] ??= { items: [], correct: 0, total: 0 };
      perTopic[t].items.push(item);
      perTopic[t].total++;
      if (isCorrect) perTopic[t].correct++;

      perDifficulty[q.difficulty] ??= { correct: 0, total: 0 };
      perDifficulty[q.difficulty].total++;
      if (isCorrect) perDifficulty[q.difficulty].correct++;
    }

    // Insert responses (single batch)
    if (responseRows.length > 0) {
      const { error: rErr } = await supabase.from("responses").insert(responseRows);
      if (rErr) throw rErr;
    }

    const total = attempt.total || responseRows.length || 1;
    const accuracy = total > 0 ? correctCount / total : 0;
    const avg_time_ms = responseRows.length > 0 ? Math.round(totalTime / responseRows.length) : 0;

    // Update IRT theta from current attempt
    const newTheta = updateTheta(Number(attempt.theta ?? 0), irtItems);

    // Update attempt
    const { data: updatedAttempt } = await supabase
      .from("exam_attempts")
      .update({
        status: "submitted",
        submitted_at: new Date().toISOString(),
        score: correctCount,
        correct_count: correctCount,
        accuracy,
        avg_time_ms,
        theta: newTheta,
      })
      .eq("id", attempt.id)
      .select()
      .single();

    // Update user_skill_profile (theta running avg + topic mastery + bandit)
    const { data: profile } = await supabase
      .from("user_skill_profile")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    const prevAttempts = profile?.attempts ?? 0;
    const prevAcc = Number(profile?.accuracy ?? 0);
    const newAttempts = prevAttempts + 1;
    const newAcc = (prevAcc * prevAttempts + accuracy) / newAttempts;

    // Smoothed user theta
    const userPrior = Number(profile?.theta ?? 0);
    const smoothedTheta = Number((userPrior * 0.6 + newTheta * 0.4).toFixed(4));

    // Topic mastery
    const topicMastery = (profile?.topic_mastery ?? {}) as Record<string, { theta: number; n: number; accuracy: number }>;
    for (const [topic, data] of Object.entries(perTopic)) {
      const prior = topicMastery[topic]?.theta ?? smoothedTheta;
      const t = updateTheta(prior, data.items, 5);
      const n = (topicMastery[topic]?.n ?? 0) + data.total;
      const a = ((topicMastery[topic]?.accuracy ?? 0) * (topicMastery[topic]?.n ?? 0) + data.correct) / n;
      topicMastery[topic] = { theta: t, n, accuracy: Number(a.toFixed(3)) };
    }

    // Bandit state — per difficulty band, track running reward (accuracy)
    const bandit = (profile?.bandit_state ?? {}) as Record<string, { n: number; reward: number }>;
    for (const [diffStr, d] of Object.entries(perDifficulty)) {
      const key = String(diffStr);
      const prev = bandit[key] ?? { n: 0, reward: 0.5 };
      const newN = prev.n + d.total;
      const newReward = (prev.reward * prev.n + d.correct) / newN;
      bandit[key] = { n: newN, reward: Number(newReward.toFixed(3)) };
    }

    if (profile) {
      await supabase
        .from("user_skill_profile")
        .update({
          theta: smoothedTheta,
          attempts: newAttempts,
          accuracy: Number(newAcc.toFixed(3)),
          topic_mastery: topicMastery,
          bandit_state: bandit,
        })
        .eq("user_id", user.id);
    } else {
      await supabase.from("user_skill_profile").insert({
        user_id: user.id,
        theta: smoothedTheta,
        attempts: newAttempts,
        accuracy: Number(newAcc.toFixed(3)),
        topic_mastery: topicMastery,
        bandit_state: bandit,
      });
    }

    // Build per-question result review
    const review = body.answers.map((ans) => {
      const q = qMap.get(ans.question_id);
      return q
        ? {
            question_id: q.id,
            question: q.question,
            options: q.options,
            correct_index: q.correct_index,
            selected_index: ans.selected_index,
            is_correct: ans.selected_index === q.correct_index,
            explanation: q.explanation,
            topic: q.topic,
            difficulty: q.difficulty,
          }
        : null;
    }).filter(Boolean);

    const topicBreakdown = Object.entries(perTopic).map(([topic, d]) => ({
      topic,
      correct: d.correct,
      total: d.total,
      accuracy: Number((d.correct / d.total).toFixed(3)),
      mastery_theta: topicMastery[topic]?.theta ?? null,
    }));

    // ===== Gamification =====
    let xpEarned = 0;
    for (const r of responseRows) {
      if (r.is_correct) xpEarned += 10 + (r.difficulty - 1) * 3;
    }
    if (accuracy >= 0.9 && total >= 10) xpEarned += 50;
    if (accuracy === 1) xpEarned += 25;

    let stats: any = null;
    if (xpEarned > 0) {
      const { data: s } = await supabase.rpc("award_xp", {
        _user_id: user.id, _amount: xpEarned, _reason: "exam_submission", _attempt_id: attempt.id,
      });
      stats = s;
    } else {
      const { data: s } = await supabase.from("user_stats").select("*").eq("user_id", user.id).maybeSingle();
      stats = s;
    }

    const newBadges: string[] = [];
    const { data: allBadges } = await supabase.from("badges").select("id, code, criteria");
    const { data: ownedBadges } = await supabase.from("user_badges").select("badge_id").eq("user_id", user.id);
    const ownedSet = new Set(ownedBadges?.map((b) => b.badge_id) ?? []);
    const totalQuestions = (await supabase.from("responses").select("id", { count: "exact", head: true }).eq("user_id", user.id)).count ?? 0;

    for (const b of allBadges ?? []) {
      if (ownedSet.has(b.id)) continue;
      const c = b.criteria as any;
      let earn = false;
      if (c.attempts && newAttempts >= c.attempts) earn = true;
      if (c.streak && stats?.current_streak >= c.streak) earn = true;
      if (c.accuracy && c.min_q && accuracy >= c.accuracy && total >= c.min_q) earn = true;
      if (c.questions && totalQuestions >= c.questions) earn = true;
      if (c.xp && stats?.xp >= c.xp) earn = true;
      if (earn) {
        await supabase.from("user_badges").insert({ user_id: user.id, badge_id: b.id });
        newBadges.push(b.code);
      }
    }

    return new Response(
      JSON.stringify({
        attempt: updatedAttempt,
        review,
        topicBreakdown,
        skill: { theta: smoothedTheta, attempts: newAttempts, accuracy: Number(newAcc.toFixed(3)) },
        gamification: { xp_earned: xpEarned, stats, new_badges: newBadges },
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    console.error("submit-exam error", e);
    const msg = e instanceof Error ? e.message : "Unknown error";
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
