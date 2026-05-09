// Verifies Razorpay checkout signature for one-time orders, marks payment captured,
// and applies entitlements. Subscription state is also handled here for the auth event.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

async function hmacHex(secret: string, payload: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } },
    );
    const supa = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

    const body = await req.json();
    const {
      razorpay_order_id, razorpay_payment_id, razorpay_signature,
      razorpay_subscription_id,
    } = body;

    const secret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!secret) {
      return new Response(JSON.stringify({ error: "missing secret" }), { status: 500, headers: corsHeaders });
    }

    let valid = false;
    if (razorpay_subscription_id && razorpay_payment_id && razorpay_signature) {
      const expected = await hmacHex(secret, `${razorpay_payment_id}|${razorpay_subscription_id}`);
      valid = expected === razorpay_signature;
    } else if (razorpay_order_id && razorpay_payment_id && razorpay_signature) {
      const expected = await hmacHex(secret, `${razorpay_order_id}|${razorpay_payment_id}`);
      valid = expected === razorpay_signature;
    }

    if (!valid) {
      return new Response(JSON.stringify({ error: "invalid signature" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (razorpay_order_id) {
      const { data: pay } = await supa.from("payments")
        .update({ status: "captured", razorpay_payment_id })
        .eq("razorpay_order_id", razorpay_order_id)
        .eq("user_id", user.id)
        .select().maybeSingle();
      if (pay?.plan_id) {
        await supa.rpc("apply_plan_entitlements", { _user_id: user.id, _plan_id: pay.plan_id });
      }
    }

    if (razorpay_subscription_id) {
      await supa.from("user_subscriptions")
        .update({ status: "active" })
        .eq("razorpay_subscription_id", razorpay_subscription_id)
        .eq("user_id", user.id);
      const { data: sub } = await supa.from("user_subscriptions")
        .select("plan_id").eq("razorpay_subscription_id", razorpay_subscription_id).maybeSingle();
      if (sub?.plan_id) {
        await supa.rpc("apply_plan_entitlements", { _user_id: user.id, _plan_id: sub.plan_id });
      }
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
