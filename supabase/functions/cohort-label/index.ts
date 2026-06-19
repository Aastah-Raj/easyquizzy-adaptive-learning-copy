import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
  const authHeader = req.headers.get("Authorization") ?? "";

  // Allow: (a) cron with service-role key, or (b) admin user
  let allowed = false;
  if (authHeader === `Bearer ${SERVICE_ROLE}`) {
    allowed = true;
  } else if (authHeader.startsWith("Bearer ")) {
    const userClient = createClient(SUPABASE_URL, ANON, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: u } = await userClient.auth.getUser();
    if (u?.user) {
      const { data: isAdmin } = await userClient.rpc("has_role", {
        _user_id: u.user.id,
        _role: "admin",
      });
      if (isAdmin) allowed = true;
    }
  }
  if (!allowed) {
    return new Response(JSON.stringify({ error: "Forbidden" }), {
      status: 403,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
  const url = new URL(req.url);
  const metricsOnly = url.searchParams.get("metrics") === "1";

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* no body */ }

  const filters = {
    _from: (body._from as string) ?? null,
    _to: (body._to as string) ?? null,
    _exam_type: (body._exam_type as string) || null,
    _difficulty: (body._difficulty as string) || null,
    _tier: (body._tier as string) || null,
  };
  const rpcArgs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(filters)) if (v !== null) rpcArgs[k] = v;
  // kpi_cohort_metrics doesn't accept _tier
  const metricsArgs = { ...rpcArgs };
  delete (metricsArgs as Record<string, unknown>)._tier;

  if (!metricsOnly) {
    const { error: e1 } = await admin.rpc("label_user_cohorts");
    if (e1) {
      return new Response(JSON.stringify({ error: e1.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  }

  const [{ data: dist }, { data: metrics }, { data: examTypes }, { data: trends }] = await Promise.all([
    admin.rpc("kpi_cohort_distribution"),
    admin.rpc("kpi_cohort_metrics", metricsArgs),
    admin.rpc("kpi_exam_types"),
    admin.rpc("kpi_cohort_trends", rpcArgs),
  ]);

  return new Response(JSON.stringify({ distribution: dist, metrics, exam_types: examTypes, trends }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
