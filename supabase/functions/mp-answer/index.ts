import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface AnswerBody {
  room_id: string;
  question_idx: number;
  selected_index: number | null;
  time_ms: number;
}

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
    const body = (await req.json()) as AnswerBody;
    if (!body?.room_id) return json({ error: "Invalid body" }, 400);

    const { data: room } = await admin.from("match_rooms").select("*").eq("id", body.room_id).maybeSingle();
    if (!room) return json({ error: "Room not found" }, 404);
    if (room.status !== "active") return json({ error: "Room not active" }, 400);

    const isHost = room.host_id === user.id;
    const isOpp = room.opponent_id === user.id;
    if (!isHost && !isOpp) return json({ error: "Forbidden" }, 403);

    const qid = room.question_ids[body.question_idx];
    if (!qid) return json({ error: "Bad question idx" }, 400);

    const { data: q } = await admin
      .from("question_bank")
      .select("id, correct_index, difficulty")
      .eq("id", qid)
      .single();
    if (!q) return json({ error: "Question missing" }, 500);

    const isCorrect = body.selected_index === q.correct_index;
    // Speed bonus: faster -> more points (max 30s)
    const timeBonus = Math.max(0, 30000 - Math.min(30000, body.time_ms ?? 30000));
    const points = isCorrect ? 100 + Math.round(timeBonus / 300) + (q.difficulty - 1) * 10 : 0;

    const myAnswers = isHost ? [...(room.host_answers as any[])] : [...(room.opponent_answers as any[])];
    if (myAnswers.find((a: any) => a.idx === body.question_idx)) {
      return json({ error: "Already answered" }, 400);
    }
    myAnswers.push({ idx: body.question_idx, selected: body.selected_index, correct: isCorrect, points, time_ms: body.time_ms });

    const updates: any = { updated_at: new Date().toISOString() };
    if (isHost) {
      updates.host_answers = myAnswers;
      updates.host_score = (room.host_score ?? 0) + points;
    } else {
      updates.opponent_answers = myAnswers;
      updates.opponent_score = (room.opponent_score ?? 0) + points;
    }

    // Determine if both players answered current_idx → advance
    const otherAnswers = isHost ? (room.opponent_answers as any[]) : (room.host_answers as any[]);
    const otherDone = otherAnswers.some((a: any) => a.idx === body.question_idx);
    if (otherDone) {
      const nextIdx = body.question_idx + 1;
      if (nextIdx >= room.num_questions) {
        updates.status = "finished";
        updates.finished_at = new Date().toISOString();
        const hostFinal = (isHost ? updates.host_score : room.host_score);
        const oppFinal = (isHost ? room.opponent_score : updates.opponent_score);
        if (hostFinal > oppFinal) updates.winner_id = room.host_id;
        else if (oppFinal > hostFinal) updates.winner_id = room.opponent_id;
      } else {
        updates.current_idx = nextIdx;
      }
    }

    const { data: updated, error } = await admin
      .from("match_rooms").update(updates).eq("id", room.id).select().single();
    if (error) throw error;

    // Award XP if finished
    if (updated.status === "finished") {
      const winnerId = updated.winner_id as string | null;
      const hostXp = winnerId === room.host_id ? 100 : winnerId == null ? 30 : 10;
      const oppXp = winnerId === room.opponent_id ? 100 : winnerId == null ? 30 : 10;
      await admin.rpc("award_xp", { _user_id: room.host_id, _amount: hostXp, _reason: "battle_result", _attempt_id: null });
      await admin.rpc("award_xp", { _user_id: room.opponent_id!, _amount: oppXp, _reason: "battle_result", _attempt_id: null });
    }

    return json({ room: updated, you: { isCorrect, points } });
  } catch (e) {
    console.error("mp-answer", e);
    return json({ error: e instanceof Error ? e.message : "Unknown" }, 500);
  }
});

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
