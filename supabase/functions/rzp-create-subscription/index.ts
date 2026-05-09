// Creates a Razorpay subscription. Lazily creates the Razorpay plan if missing.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const auth = req.headers.get("Authorization") ?? "";
    const supa = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } },
    );
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

    const { plan_id, total_count = 12 } = await req.json();
    const { data: plan } = await supa
      .from("billing_plans").select("*").eq("id", plan_id).maybeSingle();
    if (!plan || plan.kind !== "subscription") {
      return new Response(JSON.stringify({ error: "subscription plan not found" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!keyId || !keySecret) {
      return new Response(JSON.stringify({ error: "Razorpay keys not configured" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const basic = btoa(`${keyId}:${keySecret}`);

    // Ensure Razorpay plan exists
    let razorpay_plan_id = plan.razorpay_plan_id as string | null;
    if (!razorpay_plan_id) {
      const planRes = await fetch("https://api.razorpay.com/v1/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Basic ${basic}` },
        body: JSON.stringify({
          period: plan.interval ?? "monthly",
          interval: plan.interval_count ?? 1,
          item: {
            name: plan.name,
            amount: plan.amount_paise,
            currency: plan.currency,
            description: plan.description ?? plan.name,
          },
          notes: { plan_code: plan.code },
        }),
      });
      const planJson = await planRes.json();
      if (!planRes.ok) {
        return new Response(JSON.stringify({ error: "rzp_plan_error", details: planJson }), {
          status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      razorpay_plan_id = planJson.id;
      await supa.from("billing_plans").update({ razorpay_plan_id }).eq("id", plan.id);
    }

    const subRes = await fetch("https://api.razorpay.com/v1/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${basic}` },
      body: JSON.stringify({
        plan_id: razorpay_plan_id,
        total_count,
        customer_notify: 1,
        notes: { user_id: user.id, plan_id: plan.id, plan_code: plan.code },
      }),
    });
    const sub = await subRes.json();
    if (!subRes.ok) {
      return new Response(JSON.stringify({ error: "rzp_sub_error", details: sub }), {
        status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    await supa.from("user_subscriptions").insert({
      user_id: user.id,
      plan_id: plan.id,
      razorpay_subscription_id: sub.id,
      status: sub.status ?? "created",
    });

    return new Response(JSON.stringify({
      subscription_id: sub.id,
      key_id: keyId,
      short_url: sub.short_url,
      plan: { id: plan.id, name: plan.name, code: plan.code },
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
