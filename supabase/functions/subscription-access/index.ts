import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders });

  const authorization = req.headers.get("Authorization");
  const token = authorization?.replace(/^Bearer\\s+/i, "");
  if (!token) return Response.json({ error: "Authentication required" }, { status: 401, headers: corsHeaders });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anonKey) return Response.json({ error: "Server configuration unavailable" }, { status: 500, headers: corsHeaders });

  try {
    const supabase = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData.user) return Response.json({ error: "Invalid session" }, { status: 401, headers: corsHeaders });

    const body = await req.json().catch(() => ({}));
    const organizationId = typeof body.organization_id === "string" ? body.organization_id : "";
    const operation = typeof body.operation === "string" ? body.operation : "app";
    if (!organizationId) return Response.json({ error: "organization_id is required" }, { status: 400, headers: corsHeaders });

    const { data, error } = await supabase.rpc("check_subscription_access", {
      p_organization_id: organizationId,
      p_operation: operation,
    });
    if (error) {
      const denied = error.code === "42501" || error.code === "28000";
      return Response.json({ error: denied ? "Access denied" : "Unable to evaluate subscription", code: error.code }, { status: denied ? 403 : 500, headers: corsHeaders });
    }
    return Response.json(data, { status: data?.allowed === true ? 200 : 403, headers: corsHeaders });
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400, headers: corsHeaders });
  }
});
