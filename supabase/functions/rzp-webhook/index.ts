// Razorpay webhook. Public endpoint (verify_jwt=false). Verifies signature, idempotent.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

async function hmacHex(secret: string, payload: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const raw = await req.text();
  const signature = req.headers.get("x-razorpay-signature") ?? "";
  const secret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  if (!secret) return new Response("missing webhook secret", { status: 500 });

  const expected = await hmacHex(secret, raw);
  if (expected !== signature) return new Response("invalid signature", { status: 400 });

  let event: any;
  try { event = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }

  const supa = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Idempotency
  const eventId = event.id ?? `${event.event}_${event.created_at}_${event?.payload?.payment?.entity?.id ?? ""}`;
  const { error: dupErr } = await supa.from("razorpay_events").insert({
    event_id: eventId, event_type: event.event, payload: event,
  });
  if (dupErr && !String(dupErr.message).includes("duplicate")) {
    return new Response("log error", { status: 500 });
  }
  if (dupErr) return new Response("ok", { status: 200 });

  try {
    const type = event.event as string;
    const pay = event?.payload?.payment?.entity;
    const sub = event?.payload?.subscription?.entity;

    if (type === "payment.captured" && pay) {
      const { data: row } = await supa.from("payments")
        .update({ status: "captured", razorpay_payment_id: pay.id, method: pay.method })
        .eq("razorpay_order_id", pay.order_id).select().maybeSingle();
      if (row?.user_id && row?.plan_id) {
        await supa.rpc("apply_plan_entitlements", { _user_id: row.user_id, _plan_id: row.plan_id });
      }
    } else if (type === "payment.failed" && pay) {
      await supa.from("payments")
        .update({ status: "failed", razorpay_payment_id: pay.id, method: pay.method })
        .eq("razorpay_order_id", pay.order_id);
    } else if (type === "subscription.activated" || type === "subscription.charged") {
      if (sub) {
        const periodEnd = sub.current_end ? new Date(sub.current_end * 1000).toISOString() : null;
        const periodStart = sub.current_start ? new Date(sub.current_start * 1000).toISOString() : null;
        const { data: usub } = await supa.from("user_subscriptions")
          .update({
            status: "active",
            current_period_start: periodStart,
            current_period_end: periodEnd,
          })
          .eq("razorpay_subscription_id", sub.id).select().maybeSingle();
        if (usub?.user_id && usub?.plan_id) {
          await supa.rpc("apply_plan_entitlements", {
            _user_id: usub.user_id, _plan_id: usub.plan_id, _period_end: periodEnd,
          });
        }
      }
    } else if (type === "subscription.cancelled" || type === "subscription.completed" || type === "subscription.halted") {
      if (sub) {
        await supa.from("user_subscriptions")
          .update({ status: type.split(".")[1] })
          .eq("razorpay_subscription_id", sub.id);
      }
    }
  } catch (e) {
    console.error("webhook handler error", e);
  }
  return new Response("ok", { status: 200 });
});
