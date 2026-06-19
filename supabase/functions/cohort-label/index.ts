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

  if (!metricsOnly) {
    const { error: e1 } = await admin.rpc("label_user_cohorts");
    if (e1) {
      return new Response(JSON.stringify({ error: e1.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  }

  const [{ data: dist }, { data: metrics }] = await Promise.all([
    admin.rpc("kpi_cohort_distribution"),
    admin.rpc("kpi_cohort_metrics"),
  ]);

  return new Response(JSON.stringify({ distribution: dist, metrics }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
