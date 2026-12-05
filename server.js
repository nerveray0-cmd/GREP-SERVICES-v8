import express from "express";
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.CAIMEX_BASE_URL || "https://api.caimex.ai/v1";
const KEY = process.env.CAIMEX_API_KEY;
const MODEL = process.env.CAIMEX_MODEL || "caimex/auto";
const PORT = Number(process.env.PORT) || 3000;
const TOP_N_AGENTS = 3;

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.warn(
    "WARNING: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing. Configure environment variables before using database endpoints."
  );
}

const supabase = createClient(
  SUPABASE_URL || "https://placeholder.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY || "placeholder",
  { auth: { persistSession: false } }
);

const app = express();
app.use(express.json({ limit: "60kb" }));
app.use(express.static("public"));

// ---------- Rate Limiter ----------
const hits = new Map();
app.use("/api", (req, res, next) => {
  const now = Date.now();
  const key = req.ip || "local";
  const recent = (hits.get(key) || []).filter((t) => now - t < 60000);
  recent.push(now);
  hits.set(key, recent);
  if (recent.length > 300) {
    return res
      .status(429)
      .json({ error: "Too many requests. Please wait a moment." });
  }
  next();
});

const sha = (s) =>
  crypto.createHash("sha256").update(String(s ?? "")).digest("hex");
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const AREAS = {
  cbd: [-17.8292, 31.0522],
  mbare: [-17.8587, 31.0388],
  avondale: [-17.804, 31.036],
  highfield: [-17.88, 30.99],
  borrowdale: [-17.77, 31.09],
  chitungwiza: [-18.0127, 31.0755],
  "warren park": [-17.834, 30.978],
  kuwadzana: [-17.83, 30.94],
  mabvuku: [-17.83, 31.13],
  budiriro: [-17.91, 30.94],
  "glen norah": [-17.9, 30.97],
  eastlea: [-17.8394, 31.0757],
};

const SERVICES = [
  "cash_out",
  "cash_in",
  "airtime",
  "line_reg",
  "line_replace",
  "airtime_wholesale",
];

const SERVICE_LABELS = {
  cash_out: "Cash Out",
  cash_in: "Cash In (Deposit)",
  airtime: "Airtime Top-Up",
  line_reg: "New Line Registration",
  line_replace: "SIM Line Replacement",
  airtime_wholesale: "Airtime Wholesale",
};

const UNAVAILABLE_LABELS = {
  insufficient_cash: "Insufficient physical cash available",
  insufficient_float: "Insufficient EcoCash float available",
  service_unavailable: "Requested service currently unavailable at this booth",
  insufficient_inventory: "Insufficient SIM card or airtime stock",
};

// Track recent availability confirmations in memory as an additional concurrency guard
// alongside deterministic database state checks.
const recentConfirmations = new Map();

function isValidCoords(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat < -15 &&
    nLat > -23 &&
    nLng > 25 &&
    nLng < 34
  );
}

// ---------- Auto-Seed Supabase if Empty ----------
async function ensureSeeded() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return;
  const { count, error } = await supabase
    .from("agents")
    .select("*", { count: "exact", head: true });
  if (error || (count && count > 0)) return;

  const names = [
    ["Tendai's Mobile Money", "mbare", ["cash_in", "cash_out", "airtime", "line_replace"]],
    ["Ruvimbo Cash & SIM Hub", "mbare", ["cash_in", "cash_out", "line_reg", "line_replace", "airtime_wholesale"]],
    ["Farai EcoCash Express", "cbd", ["cash_in", "cash_out", "airtime", "line_reg", "line_replace", "airtime_wholesale"]],
    ["Chipo Financial Kiosk", "cbd", ["cash_in", "cash_out", "airtime", "line_replace"]],
    ["Blessing Cash & Airtime", "avondale", ["cash_in", "cash_out", "airtime", "line_reg"]],
    ["Tafadzwa Agency", "highfield", ["cash_in", "cash_out", "airtime", "line_replace"]],
    ["Nyasha Money Point", "highfield", ["cash_in", "cash_out", "line_reg", "airtime_wholesale"]],
    ["Kudzai EcoCash", "borrowdale", ["cash_in", "cash_out", "airtime", "line_reg"]],
    ["Rudo Cash Point", "chitungwiza", ["cash_in", "cash_out", "airtime", "line_replace"]],
    ["Tino Mobile Hub", "chitungwiza", ["cash_in", "cash_out", "line_reg", "airtime_wholesale"]],
    ["Shamiso Agency", "warren park", ["cash_in", "cash_out", "airtime"]],
    ["Tapiwa EcoCash", "kuwadzana", ["cash_in", "cash_out", "airtime", "line_replace"]],
    ["Memory Cash Point", "mabvuku", ["cash_in", "cash_out", "airtime"]],
    ["Simba Money Hub", "budiriro", ["cash_in", "cash_out", "line_reg", "airtime_wholesale"]],
    ["Grace Services", "glen norah", ["cash_in", "cash_out", "airtime", "line_replace"]],
  ];
  const offsets = [
    [0.0022, 0.0018], [-0.0031, 0.0025], [0.0019, -0.0028], [-0.0025, -0.0021],
    [0.0028, 0.0015], [-0.0018, 0.0032], [0.0030, -0.0019], [-0.0022, -0.0026],
    [0.0024, 0.0021], [-0.0029, -0.0017], [0.0017, 0.0029], [-0.0026, 0.0022],
    [0.0021, -0.0024], [-0.0019, -0.0029], [0.0027, 0.0016],
  ];

  for (let i = 0; i < names.length; i++) {
    const [business, area, services] = names[i];
    const [lat, lng] = AREAS[area];
    const [dLat, dLng] = offsets[i];
    const id = "a" + (i + 1);
    await supabase
      .from("agents")
      .upsert(
        {
          id,
          name: business.split(" ")[0].replace("'s", ""),
          business,
          phone: `077000${String(i + 1).padStart(4, "0")}`,
          area,
          lat: Number((lat + dLat).toFixed(5)),
          lng: Number((lng + dLng).toFixed(5)),
          hours: "08:00-17:30",
          online: true,
          code_hash: sha("demo1234"),
        },
        { onConflict: "id" }
      );

    for (const s of services) {
      await supabase
        .from("agent_services")
        .upsert(
          { agent_id: id, service_code: s, enabled: true },
          { onConflict: "agent_id,service_code" }
        );
    }
    await initializeAgentDefaults(id);
  }
  console.log("Seeded 15 initial agents in Supabase.");
}

// Initializes currency balances only. Does NOT pre-seed inventory or pricing records.
async function initializeAgentDefaults(agentId) {
  await supabase
    .from("financial_balances")
    .upsert(
      [
        { agent_id: agentId, currency: "USD", physical_cash: 0, ecocash_float: 0 },
        { agent_id: agentId, currency: "ZiG", physical_cash: 0, ecocash_float: 0 },
      ],
      { onConflict: "agent_id,currency" }
    );
}

ensureSeeded().catch((e) => console.error("Seed check error:", e.message));

// ---------- Helpers ----------
const km = (a, b, c, d) => {
  const r = (x) => (x * Math.PI) / 180;
  const dLat = r(c - a);
  const dLng = r(d - b);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

const travelTimes = (distKm) => ({
  walkMin: Math.max(1, Math.round((distKm / 4.8) * 60)),
  driveMin: Math.max(1, Math.round((distKm / 28) * 60)),
});

function extractAuthCredentials(req) {
  const b = req.body || {};
  const q = req.query || {};
  const agentId = String(
    b.agentId || b.agent_id || req.headers["x-agent-id"] || q.agentId || ""
  ).trim();
  const phone = String(
    b.phone || req.headers["x-agent-phone"] || q.phone || ""
  )
    .replace(/[\s-]/g, "")
    .trim();
  const code = String(
    b.code || b.private_code || req.headers["x-agent-code"] || q.code || ""
  ).trim();
  return { agentId, phone, code };
}

async function verifyAgent(agentIdOrPhone, code, byPhone = false) {
  if (!code) return null;
  const identifier = String(agentIdOrPhone || "").trim();
  if (!identifier) return null;

  const query = supabase.from("agents").select("*");
  const { data: agent, error } = byPhone
    ? await query.eq("phone", identifier).single()
    : await query.eq("id", identifier).single();

  if (error || !agent) return null;

  // Constant-time digest comparison
  const expectedBuf = Buffer.from(String(agent.code_hash || ""), "hex");
  const actualHex = sha(code);
  const actualBuf = Buffer.from(actualHex, "hex");
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }
  return agent;
}

async function authenticateAgentRequest(req, res) {
  const { agentId, phone, code } = extractAuthCredentials(req);
  if (!code || (!agentId && !phone)) {
    res.status(401).json({ error: "Authentication credentials required." });
    return null;
  }
  const agent = agentId
    ? await verifyAgent(agentId, code, false)
    : await verifyAgent(phone, code, true);

  if (!agent) {
    res.status(403).json({ error: "Unauthorized agent credentials." });
    return null;
  }

  // If both agentId and phone are provided, ensure they refer to the same authenticated agent
  if (agentId && phone && agent.phone !== phone) {
    res.status(403).json({ error: "Agent identity mismatch." });
    return null;
  }

  return agent;
}

async function getCommissionRule() {
  const { data } = await supabase
    .from("commission_rules")
    .select("*")
    .eq("is_active", true)
    .limit(1)
    .single();
  return (
    data || {
      rule_code: "ecocash_default",
      commission_rate: 0.013,
      imtt_rate: 0.02,
      max_fee_cap: 500,
      cap_applies_to: "configurable_rule_pending_verification",
    }
  );
}

export function calculateFinancialBreakdown({
  category,
  principalAmount,
  amountReceived,
  unitCost,
  customerFee,
  rule,
}) {
  const principal = round2(principalAmount);
  const received = round2(
    amountReceived !== undefined && amountReceived !== null && amountReceived !== ""
      ? amountReceived
      : principalAmount
  );
  const cost = round2(unitCost);
  const custFee = round2(customerFee);
  const commRate = Number(rule?.commission_rate ?? 0.013);
  const imttRate = Number(rule?.imtt_rate ?? 0.02);
  const maxCap = Number(rule?.max_fee_cap ?? 500);

  let commissionAmount = 0;
  let imttAmount = 0;
  let productProfit = 0;

  if (category === "cash_in" || category === "cash_out") {
    const rawCommission = principal * commRate;
    commissionAmount = round2(
      maxCap > 0 ? Math.min(rawCommission, maxCap) : rawCommission
    );
    imttAmount = round2(principal * imttRate); // Strictly separated from agent profit
  } else {
    productProfit = round2(received - cost);
  }

  const netAgentEarnings = round2(commissionAmount + productProfit + custFee);
  return {
    principal_amount: principal,
    amount_received: received,
    unit_cost: cost,
    customer_fee: custFee,
    commission_amount: commissionAmount,
    imtt_amount: imttAmount,
    product_profit: productProfit,
    net_agent_earnings: netAgentEarnings,
  };
}

// Fetch complete transaction & expense records using paginated chunks (never capped at 200/100)
async function fetchAllAgentFinancialRecords(agentId) {
  const PAGE_SIZE = 500;
  const transactions = [];
  const expenses = [];

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("transactions")
      .select("*")
      .eq("agent_id", agentId)
      .eq("status", "confirmed")
      .order("occurred_at", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    transactions.push(...data);
    if (data.length < PAGE_SIZE) break;
  }

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("expenses")
      .select("*")
      .eq("agent_id", agentId)
      .order("incurred_at", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    expenses.push(...data);
    if (data.length < PAGE_SIZE) break;
  }

  return { transactions, expenses };
}

export function aggregateFinancialRecords(transactions, expenses, options = {}) {
  const currencyFilter =
    options.currency && ["USD", "ZiG"].includes(options.currency)
      ? options.currency
      : null;
  const categoryFilter =
    options.category && options.category !== "all" ? options.category : null;
  const fromDate = options.from ? new Date(options.from) : null;
  const toDate = options.to ? new Date(options.to) : null;

  const filteredTx = (transactions || []).filter((t) => {
    if (currencyFilter && t.currency !== currencyFilter) return false;
    if (categoryFilter && t.category !== categoryFilter) return false;
    const dt = new Date(t.occurred_at);
    if (fromDate && !Number.isNaN(fromDate.getTime()) && dt < fromDate) return false;
    if (toDate && !Number.isNaN(toDate.getTime()) && dt > toDate) return false;
    return true;
  });

  const filteredExp = (expenses || []).filter((e) => {
    if (currencyFilter && e.currency !== currencyFilter) return false;
    const dt = new Date(e.incurred_at);
    if (fromDate && !Number.isNaN(fromDate.getTime()) && dt < fromDate) return false;
    if (toDate && !Number.isNaN(toDate.getTime()) && dt > toDate) return false;
    return true;
  });

  const currencies = currencyFilter ? [currencyFilter] : ["USD", "ZiG"];
  const byCurrency = {};
  const sum = (arr, fn) =>
    round2(arr.reduce((acc, item) => acc + (Number(fn(item)) || 0), 0));

  for (const cur of currencies) {
    const cTx = filteredTx.filter((t) => t.currency === cur);
    const cExp = filteredExp.filter((e) => e.currency === cur);

    const cashInVolume = sum(
      cTx.filter((t) => t.category === "cash_in"),
      (t) => t.principal_amount
    );
    const cashOutVolume = sum(
      cTx.filter((t) => t.category === "cash_out"),
      (t) => t.principal_amount
    );
    const commissionEarned = sum(cTx, (t) => t.commission_amount);
    const imttTrackedSeparately = sum(cTx, (t) => t.imtt_amount);
    const airtimeSales = sum(
      cTx.filter((t) => t.category === "airtime_sale"),
      (t) => t.amount_received
    );
    const airtimeProfit = sum(
      cTx.filter((t) => t.category === "airtime_sale"),
      (t) => t.product_profit
    );
    const productSales = sum(
      cTx.filter((t) =>
        ["airtime_sale", "other_product"].includes(t.category)
      ),
      (t) => t.amount_received
    );
    const productProfit = sum(
      cTx.filter((t) =>
        ["airtime_sale", "other_product"].includes(t.category)
      ),
      (t) => t.product_profit
    );
    const serviceRevenue = sum(
      cTx.filter((t) =>
        ["line_reg", "line_replace", "other_service"].includes(t.category)
      ),
      (t) => t.amount_received
    );
    const simRegRevenue = sum(
      cTx.filter((t) => t.category === "line_reg"),
      (t) => t.amount_received
    );
    const simReplaceRevenue = sum(
      cTx.filter((t) => t.category === "line_replace"),
      (t) => t.amount_received
    );
    const operatingExpenses = sum(cExp, (e) => e.amount);
    const grossEarnings = sum(cTx, (t) => t.net_agent_earnings);
    const netProfitAfterExpenses = round2(grossEarnings - operatingExpenses);

    byCurrency[cur] = {
      currency: cur,
      transactionCount: cTx.length,
      expenseCount: cExp.length,
      cashInVolume,
      cashOutVolume,
      ecocashVolume: round2(cashInVolume + cashOutVolume),
      commissionEarned,
      imttTrackedSeparately,
      airtimeSales,
      airtimeProfit,
      productSales,
      productProfit,
      serviceRevenue,
      simRegRevenue,
      simReplaceRevenue,
      operatingExpenses,
      grossEarnings,
      netProfitAfterExpenses,
    };
  }

  return {
    totalTransactions: filteredTx.length,
    totalExpenses: filteredExp.length,
    byCurrency,
    transactions: filteredTx,
    expenses: filteredExp,
  };
}

// ---------- CAIMEx AI Integration (Mandatory Competition Config) ----------
const P_PARSE_REQUEST = `You extract structured search intent from a customer message in Zimbabwe (English, Shona, or Ndebele) looking for an EcoCash agent.
Return ONLY valid JSON:
{
  "service": "cash_out|cash_in|airtime|line_reg|line_replace|airtime_wholesale",
  "amount": number|null,
  "currency": "USD|ZiG",
  "area": string|null,
  "language": "en|sn|nd"
}
Never output PINs, passwords, or ID numbers.`;

const P_PARSE_TRANSACTION = `You are a financial transaction parser for an EcoCash mobile money agent in Zimbabwe.
Convert the agent's natural-language description into structured transaction JSON.
CRITICAL RULES:
1. NEVER invent or guess missing prices or amounts. If essential amount/price information is missing, set "needs_clarification": true and provide a short "clarification_question".
2. Categorize into one of: "cash_in", "cash_out", "airtime_sale", "line_reg", "line_replace", "other_service", "other_product".
3. Identify denomination or item_key if airtime or SIM is mentioned (e.g., "airtime_1", "airtime_5", "airtime_10", "blank_sim").
4. Return ONLY valid JSON:
{
  "needs_clarification": boolean,
  "clarification_question": string|null,
  "category": "cash_in|cash_out|airtime_sale|line_reg|line_replace|other_service|other_product",
  "description": string,
  "currency": "USD|ZiG",
  "principal_amount": number|null,
  "amount_received": number|null,
  "quantity": number,
  "item_key": string|null,
  "payment_method": "cash|ecocash|mixed"
}`;

const P_REPORT_ASSISTANT = `You are CAIMEx AI, a financial reporting & operational expense assistant for a GREP Services mobile money agent.
You will receive:
- The agent's question or expense note.
- Deterministic backend calculation summaries for each currency (USD and ZiG separately) and relevant matching records.
CRITICAL RULES:
1. NEVER invent or independently recalculate authoritative balances, totals, or profits. Rely strictly on the provided deterministic figures and records.
2. NEVER combine USD and ZiG into a single sum unless an explicit conversion rate is given by the user.
3. If the user is asking a question, classify intent as "report_query", identify the requested period, and provide a clear, concise, structured explanation using the exact figures provided.
4. If the user is describing an operational expense to record, classify intent as "expense_entry", extract:
   - description (string)
   - category (string, e.g. "Booth Rent", "Mobile Data", "Transport", "Utilities", "Operations")
   - amount (number|null — NEVER invent if missing)
   - currency ("USD" or "ZiG", default "USD" only if currency is obvious or omitted in USD context; if ambiguous, set needs_confirmation: false and ask via clarification_question)
   - expense_date (ISO date YYYY-MM-DD if explicitly stated like today/yesterday/specific date, otherwise null)
5. Return ONLY valid JSON:
{
  "intent": "report_query|expense_entry",
  "period_label": string,
  "answer": string,
  "expense_draft": {
    "description": string,
    "category": string,
    "amount": number|null,
    "currency": "USD|ZiG",
    "expense_date": string|null,
    "missing_fields": string[]
  } | null
}`;

async function ai(system, user) {
  if (!KEY) {
    throw new Error(
      "CAIMEX_API_KEY is not configured. Set CAIMEX_API_KEY on the server to use CAIMEx AI."
    );
  }
  const r = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) {
    throw new Error(`CAIMEx AI returned HTTP ${r.status}`);
  }
  const j = await r.json();
  const content = String(j?.choices?.[0]?.message?.content ?? "").trim();
  if (!content) {
    throw new Error("CAIMEx AI returned an empty response.");
  }
  return content;
}

const aiJson = async (s, u) => {
  const t = await ai(s, u);
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("Invalid JSON structure in CAIMEx AI response.");
  return JSON.parse(m[0]);
};

function keywordParseRequest(q) {
  const t = q.toLowerCase();
  let service = "cash_out";
  if (/replace|swap|lost\s*line|tsiva/.test(t)) service = "line_replace";
  else if (/reg|new\s*line|nyoresa/.test(t)) service = "line_reg";
  else if (/wholesale|bulk/.test(t)) service = "airtime_wholesale";
  else if (/cash\s*in|deposit|kuisa|faka/.test(t)) service = "cash_in";
  else if (/airtime|bundle/.test(t)) service = "airtime";

  const amt = t.match(/(\d+(?:\.\d+)?)/);
  const area = Object.keys(AREAS).find((k) => t.includes(k)) || null;
  const language = /ndoda|kuna|pano|mari|ndiri|pa\s/.test(t)
    ? "sn"
    : /ngifuna|ngicela|lapha/.test(t)
    ? "nd"
    : "en";
  return {
    service,
    amount: amt ? Number(amt[1]) : null,
    currency: /zig|zwg/.test(t) ? "ZiG" : "USD",
    area,
    language,
  };
}

function fallbackParseTransaction(text) {
  const t = text.toLowerCase();
  const currency = /zig|zwg/.test(t) ? "ZiG" : "USD";
  const nums = [...t.matchAll(/\$?\s*(\d+(?:\.\d+)?)/g)].map((m) =>
    Number(m[1])
  );

  let category = "other_service";
  let item_key = null;
  if (/cash[\s-]*in|deposit/.test(t)) category = "cash_in";
  else if (/cash[\s-]*out|withdraw/.test(t)) category = "cash_out";
  else if (/replace|swap/.test(t)) {
    category = "line_replace";
    item_key = "blank_sim";
  } else if (/reg|new\s*sim|new\s*line/.test(t)) {
    category = "line_reg";
    item_key = "blank_sim";
  } else if (/airtime|juice|bundle/.test(t)) {
    category = "airtime_sale";
    if (nums[0] === 1 || nums[0] === 5 || nums[0] === 10) {
      item_key = `airtime_${nums[0]}`;
    }
  }

  if (!nums.length) {
    return {
      needs_clarification: true,
      clarification_question:
        "Please include the transaction amount (e.g., 'Cash-out of $100' or 'Sold $10 airtime for $10.50').",
      category,
      description: text,
      currency,
      principal_amount: null,
      amount_received: null,
      quantity: 1,
      item_key,
      payment_method: category === "cash_out" ? "ecocash" : "cash",
    };
  }

  const principal_amount = nums[0];
  const amount_received = nums.length > 1 ? nums[1] : nums[0];
  return {
    needs_clarification: false,
    clarification_question: null,
    category,
    description: text,
    currency,
    principal_amount,
    amount_received,
    quantity: 1,
    item_key,
    payment_method: category === "cash_out" ? "ecocash" : "cash",
  };
}

// ---------- Health & Public Config ----------
app.get("/api/health", async (req, res) => {
  const { count } = await supabase
    .from("agents")
    .select("*", { count: "exact", head: true });
  res.json({
    ok: true,
    supabaseConnected: Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY),
    agentsCount: count || 0,
    caimexConfigured: Boolean(KEY),
    caimexModel: MODEL,
  });
});

app.get("/api/config", (req, res) => {
  res.json({
    supabaseUrl: SUPABASE_URL,
    supabasePublishableKey: SUPABASE_PUBLISHABLE_KEY,
    areas: Object.keys(AREAS),
    services: SERVICE_LABELS,
    caimexModel: MODEL,
  });
});

app.get("/api/map-agents", async (req, res) => {
  const { data: agents } = await supabase
    .from("agents")
    .select("id,business,area,lat,lng,hours,online")
    .eq("online", true);
  const { data: svcs } = await supabase
    .from("agent_services")
    .select("agent_id,service_code")
    .eq("enabled", true);
  const svcMap = {};
  for (const s of svcs || []) {
    (svcMap[s.agent_id] ||= []).push(s.service_code);
  }
  res.json({
    agents: (agents || []).map((a) => ({
      ...a,
      services: svcMap[a.id] || [],
    })),
  });
});

// ---------- Client Request Lifecycle ----------
app.post("/api/requests", async (req, res) => {
  const b = req.body || {};
  const rawQuery = String(b.q || "").slice(0, 300).trim();
  const locationMode = ["gps", "pin"].includes(b.locationMode)
    ? b.locationMode
    : "text";
  const clientName =
    String(b.clientName || "Walk-in Client")
      .replace(/[<>]/g, "")
      .trim()
      .slice(0, 40) || "Walk-in Client";

  if (!rawQuery) {
    return res.status(400).json({
      error: "Please describe what you need (e.g., $80 cash out near Mbare).",
      field: "q",
    });
  }

  const sensitive =
    /\b(pin|password|pasword|id\s*number)\b/i.test(rawQuery) ||
    /\b\d{6,}\b/.test(rawQuery);
  const safeText = rawQuery
    .replace(/\b\d{6,}\b/g, "[redacted]")
    .replace(/\b(pin|password|pasword)\b/gi, "[redacted]");

  let parsed;
  try {
    parsed = await aiJson(P_PARSE_REQUEST, safeText);
  } catch {
    parsed = keywordParseRequest(safeText);
  }

  const service = SERVICES.includes(parsed.service)
    ? parsed.service
    : "cash_out";
  const amount =
    Number(parsed.amount) > 0 ? round2(Number(parsed.amount)) : null;
  const currency = ["USD", "ZiG"].includes(parsed.currency)
    ? parsed.currency
    : "USD";
  const lang = ["en", "sn", "nd"].includes(parsed.language)
    ? parsed.language
    : "en";

  let refCoords = AREAS.cbd;
  let resolvedLocationLabel = "Harare";
  if (locationMode === "gps" || locationMode === "pin") {
    const lat = Number(b.lat);
    const lng = Number(b.lng);
    if (!isValidCoords(lat, lng)) {
      return res.status(400).json({
        error:
          "Please lock a valid GPS location or tap the map to pin your location.",
        field: "location",
      });
    }
    refCoords = [lat, lng];
    resolvedLocationLabel =
      locationMode === "gps"
        ? "Current GPS"
        : `Pinned (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  } else {
    const areaCandidate = String(parsed.area || safeText).toLowerCase();
    const matchedKey = Object.keys(AREAS).find((k) =>
      areaCandidate.includes(k)
    );
    if (matchedKey) {
      refCoords = AREAS[matchedKey];
      resolvedLocationLabel = matchedKey.replace(/\b\w/g, (c) =>
        c.toUpperCase()
      );
    }
  }

  const { data: allAgents } = await supabase
    .from("agents")
    .select("*")
    .eq("online", true);
  const { data: allSvcs } = await supabase
    .from("agent_services")
    .select("*")
    .eq("service_code", service)
    .eq("enabled", true);
  const eligibleIds = new Set((allSvcs || []).map((x) => x.agent_id));

  const topAgents = (allAgents || [])
    .filter((a) => eligibleIds.has(a.id))
    .map((a) => ({
      agent: a,
      distKm: km(refCoords[0], refCoords[1], a.lat, a.lng),
    }))
    .sort((x, y) => x.distKm - y.distKm)
    .slice(0, TOP_N_AGENTS);

  const reqId = "req_" + crypto.randomBytes(4).toString("hex");
  const notifiedIds = topAgents.map((x) => x.agent.id);

  const { data: created, error } = await supabase
    .from("client_requests")
    .insert({
      id: reqId,
      status: "open",
      journey_status: "searching",
      raw_query: `${clientName}: ${safeText}`,
      service_code: service,
      service_label: SERVICE_LABELS[service],
      requested_amount: amount,
      currency,
      language: lang,
      location_mode: locationMode,
      location_label: resolvedLocationLabel,
      lat: refCoords[0],
      lng: refCoords[1],
      top_count: TOP_N_AGENTS,
      notified_agent_ids: notifiedIds,
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  if (notifiedIds.length) {
    await supabase.from("notifications").insert(
      notifiedIds.map((agId) => ({
        recipient_role: "agent",
        recipient_agent_id: agId,
        recipient_request_id: reqId,
        event_type: "new_request",
        title: `New ${SERVICE_LABELS[service]} Request`,
        message: `${clientName} needs ${SERVICE_LABELS[service]}${
          amount ? ` (${currency} ${amount})` : ""
        } near ${resolvedLocationLabel}.`,
      }))
    );
  }

  res.json({ request: created, notifiedCount: notifiedIds.length, sensitive });
});

app.get("/api/requests/:id", async (req, res) => {
  const { data: r } = await supabase
    .from("client_requests")
    .select("*")
    .eq("id", req.params.id)
    .single();
  if (!r) return res.status(404).json({ error: "Request not found." });

  const { data: updates } = await supabase
    .from("request_updates")
    .select("*")
    .eq("request_id", r.id);
  const { data: clientNotifs } = await supabase
    .from("notifications")
    .select("*")
    .eq("recipient_role", "client")
    .eq("recipient_request_id", r.id)
    .order("created_at", { ascending: false });

  const agentIds = [...new Set((updates || []).map((u) => u.agent_id))];
  const { data: agents } = agentIds.length
    ? await supabase
        .from("agents")
        .select("id,business,area,phone,lat,lng")
        .in("id", agentIds)
    : { data: [] };
  const agentMap = Object.fromEntries((agents || []).map((a) => [a.id, a]));

  const replies = (updates || [])
    .map((u) => {
      const ag = agentMap[u.agent_id] || {
        business: "GREP Agent",
        area: r.location_label,
        phone: "",
        lat: r.lat,
        lng: r.lng,
      };
      const distKm = Math.round(km(r.lat, r.lng, ag.lat, ag.lng) * 100) / 100;
      const times = travelTimes(distKm);
      return {
        ...u,
        business: ag.business,
        area: ag.area,
        phone: ag.phone,
        lat: ag.lat,
        lng: ag.lng,
        distKm,
        walkMin: times.walkMin,
        driveMin: times.driveMin,
      };
    })
    .sort((a, b) => a.distKm - b.distKm);

  res.json({ request: r, replies, notifications: clientNotifs || [] });
});

// Client Cancels Request
app.post("/api/requests/:id/cancel", async (req, res) => {
  const { data: r } = await supabase
    .from("client_requests")
    .select("*")
    .eq("id", req.params.id)
    .single();
  if (!r) return res.status(404).json({ error: "Request not found." });
  if (r.status === "completed") {
    return res
      .status(409)
      .json({ error: "Completed requests cannot be cancelled." });
  }

  const reason = String(req.body?.reason || "Cancelled by client").slice(
    0,
    140
  );
  await supabase
    .from("client_requests")
    .update({
      status: "cancelled",
      journey_status: "cancelled",
      cancelled_reason: reason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", r.id);

  const targets = r.accepted_agent_id
    ? [r.accepted_agent_id]
    : r.notified_agent_ids || [];
  if (targets.length) {
    await supabase.from("notifications").insert(
      targets.map((agId) => ({
        recipient_role: "agent",
        recipient_agent_id: agId,
        recipient_request_id: r.id,
        event_type: "request_cancelled",
        title: "Client Cancelled Request",
        message: `Request ${r.id} (${r.service_label}) was cancelled by the client.`,
      }))
    );
  }

  await supabase.from("audit_logs").insert({
    actor_role: "client",
    actor_id: r.id,
    action: "cancel_request",
    entity_type: "client_request",
    entity_id: r.id,
    details: { reason },
  });

  res.json({ ok: true });
});

// Client Clicks Get Directions -> Notify Selected Agent & Update Journey Status
app.post("/api/requests/:id/directions", async (req, res) => {
  const { data: r } = await supabase
    .from("client_requests")
    .select("*")
    .eq("id", req.params.id)
    .single();
  if (!r) return res.status(404).json({ error: "Request not found." });
  if (["cancelled", "completed"].includes(r.status)) {
    return res
      .status(409)
      .json({ error: `Cannot get directions for a ${r.status} request.` });
  }

  const agentId = req.body?.agentId || r.accepted_agent_id;
  if (!agentId) {
    return res.status(400).json({ error: "Select an agent first." });
  }

  await supabase
    .from("client_requests")
    .update({
      status: "accepted",
      journey_status: "client_on_way",
      accepted_agent_id: agentId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", r.id);

  await supabase.from("notifications").insert({
    recipient_role: "agent",
    recipient_agent_id: agentId,
    recipient_request_id: r.id,
    event_type: "client_on_way",
    title: "Client Is On The Way!",
    message: `Client for ${r.service_label}${
      r.requested_amount ? ` (${r.currency} ${r.requested_amount})` : ""
    } clicked Get Directions and is travelling to your booth.`,
  });

  res.json({ ok: true, journey_status: "client_on_way" });
});

// Complete Request (Preserves History, Resets Active Client Screen)
app.post("/api/requests/:id/complete", async (req, res) => {
  const { data: r } = await supabase
    .from("client_requests")
    .select("*")
    .eq("id", req.params.id)
    .single();
  if (!r) return res.status(404).json({ error: "Request not found." });
  if (r.status === "cancelled") {
    return res
      .status(409)
      .json({ error: "Cancelled requests cannot be marked completed." });
  }

  await supabase
    .from("client_requests")
    .update({
      status: "completed",
      journey_status: "completed",
      updated_at: new Date().toISOString(),
    })
    .eq("id", r.id);

  if (r.accepted_agent_id) {
    await supabase.from("notifications").insert({
      recipient_role: "agent",
      recipient_agent_id: r.accepted_agent_id,
      recipient_request_id: r.id,
      event_type: "request_completed",
      title: "Request Completed",
      message: `Client marked request ${r.id} (${r.service_label}) as completed.`,
    });
  }

  res.json({ ok: true });
});

// Agent Replies with Persistent Custom Amount OR Inability Reason
app.post("/api/requests/:id/respond", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const { data: r } = await supabase
    .from("client_requests")
    .select("*")
    .eq("id", req.params.id)
    .single();
  if (!r) return res.status(404).json({ error: "Request not found." });

  if (["cancelled", "completed", "reviewed"].includes(r.status)) {
    return res.status(409).json({
      error: `Request ${r.id} is already ${r.status} and cannot receive new responses.`,
    });
  }

  const updateType = b.updateType === "unavailable" ? "unavailable" : "offer";

  if (updateType === "unavailable") {
    const reasonKey = UNAVAILABLE_LABELS[b.unavailableReason]
      ? b.unavailableReason
      : "service_unavailable";
    const summary = UNAVAILABLE_LABELS[reasonKey];

    await supabase.from("request_updates").upsert(
      {
        request_id: r.id,
        agent_id: agent.id,
        update_type: "unavailable",
        unavailable_reason: reasonKey,
        available_amount: null,
        offer_summary: summary,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "request_id,agent_id" }
    );

    await supabase.from("notifications").insert({
      recipient_role: "client",
      recipient_request_id: r.id,
      event_type: "agent_unavailable",
      title: `${agent.business} Cannot Fulfil Request`,
      message: `${agent.business}: ${summary}. You can select another nearby agent or submit a new request.`,
    });

    return res.json({ ok: true });
  }

  const customAmount =
    b.availableAmount !== "" &&
    b.availableAmount != null &&
    Number(b.availableAmount) > 0
      ? round2(b.availableAmount)
      : null;

  let offerSummary = "";
  if (r.service_code === "cash_out") {
    const amt = customAmount ?? r.requested_amount ?? 50;
    offerSummary =
      customAmount && r.requested_amount && customAmount < r.requested_amount
        ? `Can provide up to ${r.currency} ${amt} (requested ${r.currency} ${r.requested_amount})`
        : `Cash available: ${r.currency} ${amt}`;
  } else if (r.service_code === "cash_in") {
    const amt = customAmount ?? r.requested_amount ?? 100;
    offerSummary =
      customAmount && r.requested_amount && customAmount < r.requested_amount
        ? `Float available up to ${r.currency} ${amt} (requested ${r.currency} ${r.requested_amount})`
        : `EcoCash float available: ${r.currency} ${amt}`;
  } else if (r.service_code === "airtime_wholesale") {
    offerSummary = customAmount
      ? `Wholesale airtime up to ${r.currency} ${customAmount}`
      : "Wholesale airtime available";
  } else if (r.service_code === "line_replace") {
    offerSummary = "Blank SIM cards in stock for replacement";
  } else if (r.service_code === "line_reg") {
    offerSummary = "New SIM line registration available";
  } else {
    offerSummary = "Airtime & service available";
  }

  await supabase.from("request_updates").upsert(
    {
      request_id: r.id,
      agent_id: agent.id,
      update_type: "offer",
      unavailable_reason: null,
      available_amount: customAmount,
      offer_summary: offerSummary,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "request_id,agent_id" }
  );

  await supabase
    .from("client_requests")
    .update({
      journey_status:
        r.journey_status === "searching" ? "offers_received" : r.journey_status,
      updated_at: new Date().toISOString(),
    })
    .eq("id", r.id);

  await supabase.from("notifications").insert({
    recipient_role: "client",
    recipient_request_id: r.id,
    event_type: "agent_offer",
    title: `Offer from ${agent.business}`,
    message: offerSummary,
  });

  res.json({ ok: true, availableAmount: customAmount, offerSummary });
});


// ---------- Products & Services Catalogue + Independent Stock Movement Helpers ----------
function normalizeItemKey(rawKey, itemType = "product", name = "") {
  const base = String(rawKey || name || "").trim().toLowerCase();
  if (!base) return "";
  const denomMatch = base.match(/\$?\s*(\d+(?:\.\d+)?)\s*(?:airtime)?/);
  if (itemType === "airtime" && denomMatch && !base.startsWith("airtime_")) {
    return `airtime_${denomMatch[1]}`;
  }
  return base.replace(/[^a-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
}

function buildProductId(agentId, itemType, itemKey, currency) {
  const digest = crypto
    .createHash("sha1")
    .update(`${agentId}|${itemType}|${String(itemKey).toLowerCase()}|${currency}`)
    .digest("hex")
    .slice(0, 12);
  return `ps_${digest}`;
}

async function loadAgentCatalogueAndStock(agentId) {
  const [{ data: psRows }, { data: invRows }, { data: movRows }, { data: prcRows }, { data: svcRows }] =
    await Promise.all([
      supabase.from("products_services").select("*").eq("agent_id", agentId).order("created_at", { ascending: false }),
      supabase.from("inventory").select("*").eq("agent_id", agentId).order("id", { ascending: true }),
      supabase.from("stock_movements").select("*").eq("agent_id", agentId).order("created_at", { ascending: false }).limit(120),
      supabase.from("agent_pricing").select("*").eq("agent_id", agentId).order("item_type", { ascending: true }),
      supabase.from("agent_services").select("*").eq("agent_id", agentId),
    ]);

  const productsServices = psRows || [];
  const inventory = invRows || [];
  const stockMovements = movRows || [];

  return {
    productsServices,
    inventory,
    stockMovements,
    pricing: prcRows || [],
    services: svcRows || [],
  };
}

// ---------- CAIMEx AI Operational Assistant for Client Requests ----------
async function evaluateAgentCapability(agent, requestRecord) {
  const currency = ["USD", "ZiG"].includes(requestRecord.currency)
    ? requestRecord.currency
    : "USD";
  const serviceCode = requestRecord.service_code;

  const [{ data: svcRows }, { data: balRows }, { data: invRows }, { data: psRows }, { data: activeOffers }] =
    await Promise.all([
      supabase
        .from("agent_services")
        .select("*")
        .eq("agent_id", agent.id)
        .eq("service_code", serviceCode),
      supabase
        .from("financial_balances")
        .select("*")
        .eq("agent_id", agent.id)
        .eq("currency", currency),
      supabase
        .from("inventory")
        .select("*")
        .eq("agent_id", agent.id)
        .eq("currency", currency),
      supabase
        .from("products_services")
        .select("*")
        .eq("agent_id", agent.id)
        .eq("is_active", true),
      supabase
        .from("request_updates")
        .select("request_id, available_amount, update_type")
        .eq("agent_id", agent.id)
        .eq("update_type", "offer")
        .neq("request_id", requestRecord.id),
    ]);

  const activeCatalogue = psRows || [];
  const matchingCatalogueService = activeCatalogue.find(
    (p) =>
      p.currency === currency &&
      (p.item_type === serviceCode ||
        (serviceCode === "airtime" && p.item_type === "airtime") ||
        (serviceCode === "airtime_wholesale" && p.item_type === "airtime_wholesale") ||
        (serviceCode === "line_reg" && p.item_type === "line_reg") ||
        (serviceCode === "line_replace" && p.item_type === "line_replace") ||
        (serviceCode === "cash_in" && p.item_type === "cash_in") ||
        (serviceCode === "cash_out" && p.item_type === "cash_out"))
  );
  const serviceRow = (svcRows || [])[0];
  const serviceEnabled = Boolean(
    agent.online &&
      (matchingCatalogueService
        ? matchingCatalogueService.is_active
        : serviceRow && serviceRow.enabled)
  );

  const balance = (balRows || [])[0] || {
    physical_cash: 0,
    ecocash_float: 0,
  };
  const physicalCash = round2(balance.physical_cash);
  const ecocashFloat = round2(balance.ecocash_float);

  // Sum already-promised amounts on other open requests to avoid over-committing liquidity
  const otherOpenIds = (activeOffers || []).map((o) => o.request_id);
  let committedCash = 0;
  let committedFloat = 0;
  if (otherOpenIds.length) {
    const { data: openReqs } = await supabase
      .from("client_requests")
      .select("id, status, service_code, currency, requested_amount")
      .in("id", otherOpenIds)
      .in("status", ["open", "accepted"]);

    const openMap = Object.fromEntries((openReqs || []).map((x) => [x.id, x]));
    for (const off of activeOffers || []) {
      const oReq = openMap[off.request_id];
      if (!oReq || oReq.currency !== currency) continue;
      const amt = round2(off.available_amount ?? oReq.requested_amount ?? 0);
      if (oReq.service_code === "cash_out") committedCash = round2(committedCash + amt);
      if (oReq.service_code === "cash_in") committedFloat = round2(committedFloat + amt);
    }
  }

  const availableCash = round2(Math.max(0, physicalCash - committedCash));
  const availableFloat = round2(Math.max(0, ecocashFloat - committedFloat));
  const requestedAmt =
    Number(requestRecord.requested_amount) > 0
      ? round2(requestRecord.requested_amount)
      : null;

  const inventoryItems = invRows || [];
  const totalAirtimeStock = round2(
    inventoryItems
      .filter((i) => i.item_type === "airtime")
      .reduce((s, i) => s + (Number(i.current_stock) || 0), 0)
  );
  const totalSimStock = round2(
    inventoryItems
      .filter((i) => i.item_type === "sim_card")
      .reduce((s, i) => s + (Number(i.current_stock) || 0), 0)
  );
  const totalOtherProductStock = round2(
    inventoryItems
      .filter((i) => i.item_type === "product")
      .reduce((s, i) => s + (Number(i.current_stock) || 0), 0)
  );

  let canFulfil = false;
  let reasonCode = null;
  let reasonText = "";
  let recommendedOfferAmount = null;
  let offerSummary = "";

  if (!agent.online || !serviceRow || !serviceRow.enabled) {
    canFulfil = false;
    reasonCode = "service_unavailable";
    reasonText = `${SERVICE_LABELS[serviceCode] || serviceCode} is not enabled or the booth is currently offline.`;
  } else if (serviceCode === "cash_out") {
    const needed = requestedAmt ?? 1;
    if (availableCash <= 0 || (requestedAmt && availableCash < requestedAmt)) {
      canFulfil = false;
      reasonCode = "insufficient_cash";
      reasonText = `Available physical cash is ${currency} ${availableCash.toFixed(2)} (requested: ${currency} ${needed.toFixed(2)}).`;
    } else {
      canFulfil = true;
      recommendedOfferAmount = requestedAmt ?? availableCash;
      offerSummary = `Cash available: ${currency} ${recommendedOfferAmount}`;
    }
  } else if (serviceCode === "cash_in") {
    const needed = requestedAmt ?? 1;
    if (availableFloat <= 0 || (requestedAmt && availableFloat < requestedAmt)) {
      canFulfil = false;
      reasonCode = "insufficient_float";
      reasonText = `Available EcoCash float is ${currency} ${availableFloat.toFixed(2)} (requested: ${currency} ${needed.toFixed(2)}).`;
    } else {
      canFulfil = true;
      recommendedOfferAmount = requestedAmt ?? availableFloat;
      offerSummary = `EcoCash float available: ${currency} ${recommendedOfferAmount}`;
    }
  } else if (serviceCode === "airtime" || serviceCode === "airtime_wholesale") {
    const matchingAirtime = requestedAmt
      ? inventoryItems.find(
          (i) =>
            i.item_type === "airtime" &&
            (i.item_key === `airtime_${requestedAmt}` ||
              Number(i.sell_price) === requestedAmt)
        )
      : null;

    if (matchingAirtime && Number(matchingAirtime.current_stock) < 1) {
      canFulfil = false;
      reasonCode = "insufficient_inventory";
      reasonText = `Out of stock for ${matchingAirtime.label}.`;
    } else if (!matchingAirtime && totalAirtimeStock < 1) {
      canFulfil = false;
      reasonCode = "insufficient_inventory";
      reasonText = "No airtime stock available in inventory.";
    } else {
      canFulfil = true;
      recommendedOfferAmount = requestedAmt;
      offerSummary =
        serviceCode === "airtime_wholesale"
          ? "Wholesale airtime stock available"
          : "Airtime & service available";
    }
  } else if (serviceCode === "line_reg" || serviceCode === "line_replace") {
    if (totalSimStock < 1) {
      canFulfil = false;
      reasonCode = "insufficient_inventory";
      reasonText = "Insufficient SIM card stock available for line registration/replacement.";
    } else {
      canFulfil = true;
      offerSummary =
        serviceCode === "line_replace"
          ? "Blank SIM cards in stock for replacement"
          : "New SIM line registration available";
    }
  } else {
    canFulfil = true;
    offerSummary = `${SERVICE_LABELS[serviceCode] || "Service"} available`;
  }

  return {
    currency,
    serviceEnabled,
    balances: {
      physical_cash: physicalCash,
      ecocash_float: ecocashFloat,
      available_cash: availableCash,
      available_float: availableFloat,
    },
    stock: {
      airtime_units: totalAirtimeStock,
      sim_card_units: totalSimStock,
      other_product_units: totalOtherProductStock,
      items: inventoryItems,
    },
    catalogue: activeCatalogue.filter((p) => p.currency === currency),
    canFulfil,
    reasonCode,
    reasonText,
    recommendedOfferAmount,
    offerSummary,
  };
}

app.post("/api/agent/ai-operational-assist", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const requestId = String(b.requestId || "").trim();
  const autoSend = Boolean(b.autoSend);
  const question = String(b.question || "").trim().slice(0, 300);

  let targetRequest = null;
  if (requestId) {
    const { data: r } = await supabase
      .from("client_requests")
      .select("*")
      .eq("id", requestId)
      .single();
    if (!r) return res.status(404).json({ error: "Client request not found." });
    if (!Array.isArray(r.notified_agent_ids) || !r.notified_agent_ids.includes(agent.id)) {
      return res
        .status(403)
        .json({ error: "This client request is not routed to your booth." });
    }
    targetRequest = r;
  }

  const evaluation = targetRequest
    ? await evaluateAgentCapability(agent, targetRequest)
    : null;

  // Read-only enquiry load across authoritative products_services, inventory, stock_movements & balances
  const [{ data: allBals }, { data: allInv }, { data: allPs }, { data: allMovs }, { data: allSvcs }] =
    await Promise.all([
      supabase.from("financial_balances").select("*").eq("agent_id", agent.id),
      supabase.from("inventory").select("*").eq("agent_id", agent.id),
      supabase.from("products_services").select("*").eq("agent_id", agent.id),
      supabase.from("stock_movements").select("*").eq("agent_id", agent.id).order("created_at", { ascending: false }).limit(50),
      supabase.from("agent_services").select("*").eq("agent_id", agent.id),
    ]);

  let sentResponse = false;
  let notificationTitle = "";
  let notificationMessage = "";

  if (targetRequest && evaluation) {
    const lockKey = `${agent.id}:${targetRequest.id}`;
    const priorLock = recentConfirmations.get(lockKey);
    if (priorLock && Date.now() - priorLock < 4000) {
      return res
        .status(409)
        .json({ error: "Availability check already in progress for this request." });
    }
    recentConfirmations.set(lockKey, Date.now());

    try {
      if (evaluation.canFulfil && autoSend) {
        await supabase.from("request_updates").upsert(
          {
            request_id: targetRequest.id,
            agent_id: agent.id,
            update_type: "offer",
            unavailable_reason: null,
            available_amount: evaluation.recommendedOfferAmount,
            offer_summary: evaluation.offerSummary,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "request_id,agent_id" }
        );

        await supabase
          .from("client_requests")
          .update({
            journey_status:
              targetRequest.journey_status === "searching"
                ? "offers_received"
                : targetRequest.journey_status,
            updated_at: new Date().toISOString(),
          })
          .eq("id", targetRequest.id);

        await supabase.from("notifications").insert({
          recipient_role: "client",
          recipient_request_id: targetRequest.id,
          event_type: "agent_offer",
          title: `Offer from ${agent.business}`,
          message: evaluation.offerSummary,
        });

        sentResponse = true;
        const amtLabel = evaluation.recommendedOfferAmount
          ? ` ${evaluation.currency} ${evaluation.recommendedOfferAmount}`
          : "";
        notificationTitle = `CAIMEx AI Confirmed Availability`;
        notificationMessage = `CAIMEx AI confirmed availability for a${amtLabel} ${targetRequest.service_label.toLowerCase()} request (${targetRequest.id}).`;
      } else if (!evaluation.canFulfil && autoSend) {
        const reasonKey = evaluation.reasonCode || "service_unavailable";
        const summary = UNAVAILABLE_LABELS[reasonKey];
        await supabase.from("request_updates").upsert(
          {
            request_id: targetRequest.id,
            agent_id: agent.id,
            update_type: "unavailable",
            unavailable_reason: reasonKey,
            available_amount: null,
            offer_summary: summary,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "request_id,agent_id" }
        );

        await supabase.from("notifications").insert({
          recipient_role: "client",
          recipient_request_id: targetRequest.id,
          event_type: "agent_unavailable",
          title: `${agent.business} Cannot Fulfil Request`,
          message: `${agent.business}: ${summary}. You can select another nearby agent or submit a new request.`,
        });

        sentResponse = true;
        notificationTitle = `CAIMEx AI Could Not Fulfil Request`;
        notificationMessage = `CAIMEx AI could not fulfil a ${targetRequest.service_label.toLowerCase()} request (${targetRequest.id}): ${evaluation.reasonText}`;
      } else {
        notificationTitle = `CAIMEx AI Checked Request ${targetRequest.id}`;
        notificationMessage = evaluation.canFulfil
          ? `CAIMEx AI verified availability for ${targetRequest.service_label} (${evaluation.offerSummary}).`
          : `CAIMEx AI detected ${targetRequest.service_label} cannot be fulfilled: ${evaluation.reasonText}`;
      }

      await supabase.from("notifications").insert({
        recipient_role: "agent",
        recipient_agent_id: agent.id,
        recipient_request_id: targetRequest.id,
        event_type: evaluation.canFulfil
          ? "ai_availability_confirmed"
          : "ai_availability_blocked",
        title: notificationTitle,
        message: notificationMessage,
      });
    } finally {
      recentConfirmations.delete(lockKey);
    }
  }

  let aiSummary = null;
  if (KEY) {
    try {
      const contextPayload = JSON.stringify({
        question: question || (targetRequest ? `Assess request ${targetRequest.id}` : "Summarize booth status"),
        request: targetRequest,
        evaluation,
        balances: allBals || [],
        inventory: allInv || [],
        productsServices: allPs || [],
        stockMovements: allMovs || [],
        services: allSvcs || [],
      });
      aiSummary = await ai(
        `You are CAIMEx AI acting as an operational assistant for GREP Services agent "${agent.business}".
Use ONLY the supplied database figures from products_services, inventory, stock_movements, and financial_balances.
Never invent balances, stock, or prices. Never deduct stock or balances during enquiries.
Keep USD and ZiG separate. Provide a concise, accurate answer in 2-4 sentences.`,
        contextPayload
      );
    } catch {
      aiSummary = null;
    }
  }

  res.json({
    ok: true,
    sentResponse,
    evaluation,
    aiSummary,
    balances: allBals || [],
    inventory: allInv || [],
    productsServices: allPs || [],
    stockMovements: allMovs || [],
    services: allSvcs || [],
  });
});

// ---------- Agent Registration, Auth & Workspace State ----------
app.post("/api/agents", async (req, res) => {
  const b = req.body || {};
  const clean = (s, n) =>
    String(s || "")
      .replace(/[<>]/g, "")
      .trim()
      .slice(0, n);
  const name = clean(b.name, 40);
  const business = clean(b.business, 60);
  const phone = String(b.phone || "").replace(/[\s-]/g, "");

  if (name.length < 2) {
    return res
      .status(400)
      .json({ error: "Enter your full name.", field: "rn" });
  }
  if (business.length < 2) {
    return res
      .status(400)
      .json({ error: "Enter your business or booth name.", field: "rb" });
  }
  if (!/^(\+263|0)7\d{8}$/.test(phone)) {
    return res.status(400).json({
      error: "Enter a valid Zimbabwe mobile number (e.g., 0771234567).",
      field: "rp",
    });
  }

  const key = Object.keys(AREAS).find(
    (k) => k === String(b.area || "").toLowerCase().trim()
  );
  let lat = Number(b.lat);
  let lng = Number(b.lng);
  if (!isValidCoords(lat, lng)) {
    if (!key) {
      return res.status(400).json({
        error: "Pin your GPS location on the map or select an area.",
        field: "ra",
      });
    }
    [lat, lng] = AREAS[key];
  }

  const services = (Array.isArray(b.services) ? b.services : []).filter((s) =>
    SERVICES.includes(s)
  );
  if (!services.length) {
    return res
      .status(400)
      .json({ error: "Select at least one service.", field: "rsv" });
  }

  const code = crypto.randomBytes(3).toString("hex");
  const agentId = "a" + Date.now().toString(36);
  const areaLabel =
    key ||
    clean(b.area, 30) ||
    `GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

  const { error } = await supabase.from("agents").insert({
    id: agentId,
    name,
    business,
    phone,
    area: areaLabel,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    hours: "08:00-17:30",
    online: true,
    code_hash: sha(code),
  });
  if (error) return res.status(409).json({ error: error.message, field: "rp" });

  for (const svc of services) {
    await supabase.from("agent_services").upsert(
      { agent_id: agentId, service_code: svc, enabled: true },
      { onConflict: "agent_id,service_code" }
    );
  }
  await initializeAgentDefaults(agentId);

  // Do NOT create inventory or pricing records merely because an agent registered.
  // Agents configure inventory and prices from the dashboard after sign-in.

  res.json({
    agent: {
      id: agentId,
      name,
      business,
      phone,
      area: areaLabel,
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5)),
    },
    code,
  });
});

app.post("/api/agent/workspace", async (req, res) => {
  const b = req.body || {};
  const { phone, code } = extractAuthCredentials(req);
  if (!phone || !code) {
    return res
      .status(400)
      .json({ error: "Enter phone number and private code." });
  }

  const agent = await verifyAgent(phone, code, true);
  if (!agent) {
    return res
      .status(403)
      .json({ error: "Invalid phone number or private code." });
  }

  const [
    { data: services },
    { data: productsServices },
    { data: inventory },
    { data: stockMovements },
    { data: balances },
    { data: ledger },
    { data: transactions },
    { data: expenses },
    { data: notifs },
    rule,
  ] = await Promise.all([
    supabase.from("agent_services").select("*").eq("agent_id", agent.id),
    supabase
      .from("products_services")
      .select("*")
      .eq("agent_id", agent.id)
      .order("created_at", { ascending: false }),
    supabase.from("inventory").select("*").eq("agent_id", agent.id).order("id"),
    supabase
      .from("stock_movements")
      .select("*")
      .eq("agent_id", agent.id)
      .order("created_at", { ascending: false })
      .limit(120),
    supabase
      .from("financial_balances")
      .select("*")
      .eq("agent_id", agent.id)
      .order("currency"),
    supabase
      .from("balance_ledger")
      .select("*")
      .eq("agent_id", agent.id)
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("transactions")
      .select("*")
      .eq("agent_id", agent.id)
      .eq("status", "confirmed")
      .order("occurred_at", { ascending: false })
      .limit(200),
    supabase
      .from("expenses")
      .select("*")
      .eq("agent_id", agent.id)
      .order("incurred_at", { ascending: false })
      .limit(100),
    supabase
      .from("notifications")
      .select("*")
      .eq("recipient_role", "agent")
      .eq("recipient_agent_id", agent.id)
      .order("created_at", { ascending: false })
      .limit(30),
    getCommissionRule(),
  ]);

  const { data: openReqs } = await supabase
    .from("client_requests")
    .select("*")
    .in("status", ["open", "accepted"])
    .contains("notified_agent_ids", [agent.id])
    .order("created_at", { ascending: false });

  const reqIds = (openReqs || []).map((r) => r.id);
  const { data: myUpdates } = reqIds.length
    ? await supabase
        .from("request_updates")
        .select("*")
        .eq("agent_id", agent.id)
        .in("request_id", reqIds)
    : { data: [] };
  const updateMap = Object.fromEntries(
    (myUpdates || []).map((u) => [u.request_id, u])
  );

  const incomingRequests = (openReqs || []).map((r) => ({
    ...r,
    distKm: Math.round(km(agent.lat, agent.lng, r.lat, r.lng) * 100) / 100,
    myUpdate: updateMap[r.id] || null,
  }));

  const lowStockAlerts = (inventory || [])
    .filter((item) => {
      const init = Number(item.initial_stock) || 0;
      if (init <= 0) return false;
      const pctRemaining = (Number(item.current_stock) / init) * 100;
      return pctRemaining <= Number(item.alert_threshold_pct);
    })
    .map((item) => ({
      ...item,
      pctRemaining: Math.round(
        (Number(item.current_stock) / (Number(item.initial_stock) || 1)) * 100
      ),
    }));

  res.json({
    agent: {
      id: agent.id,
      name: agent.name,
      business: agent.business,
      phone: agent.phone,
      area: agent.area,
      lat: agent.lat,
      lng: agent.lng,
      online: agent.online,
    },
    services: services || [],
    productsServices: productsServices || [],
    inventory: inventory || [],
    stockMovements: stockMovements || [],
    lowStockAlerts,
    balances: balances || [],
    ledger: ledger || [],
    transactions: transactions || [],
    expenses: expenses || [],
    notifications: notifs || [],
    incomingRequests,
    commissionRule: rule,
  });
});

// ---------- CAIMEx AI Transaction Parsing & Confirmed Recording ----------
app.post("/api/agent/ai-parse-transaction", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const prompt = String(b.prompt || "").trim().slice(0, 400);
  if (!prompt) {
    return res
      .status(400)
      .json({ error: "Enter a transaction description first." });
  }

  let parsed;
  try {
    parsed = await aiJson(P_PARSE_TRANSACTION, prompt);
  } catch (err) {
    if (KEY) {
      return res.status(502).json({
        error: `CAIMEx AI could not interpret the transaction: ${err.message}`,
      });
    }
    parsed = fallbackParseTransaction(prompt);
  }

  const [{ data: catalogue }, rule] = await Promise.all([
    supabase.from("products_services").select("*").eq("agent_id", agent.id).eq("is_active", true),
    getCommissionRule(),
  ]);

  let unitCost = 0;
  let matchedSellPrice = null;
  let matchedProductId = null;
  const targetCurr = ["USD", "ZiG"].includes(parsed.currency) ? parsed.currency : "USD";
  const qty = Math.max(1, Number(parsed.quantity) || 1);
  const normKey = normalizeItemKey(parsed.item_key || "", parsed.item_type || "product", parsed.description || "");

  if (catalogue && catalogue.length) {
    const match = catalogue.find(
      (p) =>
        p.currency === targetCurr &&
        ((normKey && (p.item_key.toLowerCase() === normKey || p.name.toLowerCase().includes(normKey))) ||
          (!normKey && parsed.category && p.item_type === parsed.category))
    );
    if (match) {
      matchedProductId = match.id;
      unitCost = round2(Number(match.unit_cost) * qty);
      matchedSellPrice = round2(Number(match.sell_price) * qty);
    }
  }

  const effectiveReceived =
    parsed.amount_received != null && Number(parsed.amount_received) > 0
      ? round2(parsed.amount_received)
      : matchedSellPrice != null && matchedSellPrice > 0
      ? matchedSellPrice
      : round2(parsed.principal_amount || 0);

  const breakdown = parsed.needs_clarification
    ? null
    : calculateFinancialBreakdown({
        category: parsed.category || "other_service",
        principalAmount: parsed.principal_amount || 0,
        amountReceived: effectiveReceived,
        unitCost,
        customerFee: 0,
        rule,
      });

  res.json({
    interpreted: {
      ...parsed,
      product_id: matchedProductId,
      currency: targetCurr,
      amount_received: effectiveReceived,
      unit_cost: unitCost,
      ...(breakdown || {}),
    },
    commissionRule: rule,
  });
});

const seenIdempotencyKeys = new Map();

app.post("/api/agent/transactions", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const idempotencyKey = String(
    b.idempotency_key || req.headers["x-idempotency-key"] || ""
  ).trim();
  if (idempotencyKey) {
    const scopedKey = `${agent.id}:${idempotencyKey}`;
    const existing = seenIdempotencyKeys.get(scopedKey);
    if (existing && Date.now() - existing.ts < 5 * 60 * 1000) {
      return res.status(200).json({
        ok: true,
        duplicate: true,
        transaction: existing.transaction,
      });
    }
  }

  const category = b.category || "other_service";
  const currency = ["USD", "ZiG"].includes(b.currency) ? b.currency : "USD";
  const principalAmount = round2(b.principal_amount);
  const quantity = Math.max(1, Number(b.quantity) || 1);
  const requestedProductId = b.product_id ? String(b.product_id).trim() : null;
  const itemKey = b.item_key ? normalizeItemKey(b.item_key, category, b.description || "") : null;

  // Lookup authoritative product/service price & cost snapshot when configured
  let catalogueItem = null;
  if (requestedProductId) {
    const { data: pRow } = await supabase
      .from("products_services")
      .select("*")
      .eq("id", requestedProductId)
      .eq("agent_id", agent.id)
      .maybeSingle();
    if (pRow) catalogueItem = pRow;
  } else if (itemKey) {
    const { data: pRows } = await supabase
      .from("products_services")
      .select("*")
      .eq("agent_id", agent.id)
      .eq("currency", currency);
    catalogueItem =
      (pRows || []).find(
        (p) =>
          p.item_key.toLowerCase() === itemKey.toLowerCase() ||
          p.name.toLowerCase() === String(b.description || "").trim().toLowerCase()
      ) || null;
  }

  if (catalogueItem && catalogueItem.currency !== currency) {
    return res.status(400).json({
      error: `Currency mismatch: ${catalogueItem.name} is configured in ${catalogueItem.currency}, not ${currency}.`,
    });
  }

  const unitCost =
    b.unit_cost !== undefined && b.unit_cost !== "" && b.unit_cost !== null
      ? round2(Number(b.unit_cost) * (catalogueItem && !b.unit_cost_is_total ? quantity : 1))
      : catalogueItem
      ? round2(Number(catalogueItem.unit_cost) * quantity)
      : 0;

  const amountReceived =
    b.amount_received !== undefined && b.amount_received !== "" && b.amount_received !== null
      ? round2(b.amount_received)
      : catalogueItem && Number(catalogueItem.sell_price) > 0
      ? round2(Number(catalogueItem.sell_price) * quantity)
      : principalAmount;

  const customerFee = round2(b.customer_fee);

  if (principalAmount <= 0 && amountReceived <= 0) {
    return res
      .status(400)
      .json({ error: "Transaction amount must be greater than zero." });
  }

  const rule = await getCommissionRule();
  const calc = calculateFinancialBreakdown({
    category,
    principalAmount,
    amountReceived,
    unitCost,
    customerFee,
    rule,
  });

  // Fetch current balance & inventory first so we validate sufficiency before writing
  const { data: bal } = await supabase
    .from("financial_balances")
    .select("*")
    .eq("agent_id", agent.id)
    .eq("currency", currency)
    .single();

  const prevCash = Number(bal?.physical_cash || 0);
  const prevFloat = Number(bal?.ecocash_float || 0);
  let cashDelta = 0;
  let floatDelta = 0;

  if (category === "cash_in") {
    cashDelta = round2(principalAmount + customerFee);
    floatDelta = round2(-principalAmount + calc.commission_amount);
  } else if (category === "cash_out") {
    cashDelta = round2(-principalAmount);
    floatDelta = round2(principalAmount + calc.commission_amount);
  } else {
    cashDelta = round2(amountReceived + customerFee);
  }

  const nextCash = round2(prevCash + cashDelta);
  const nextFloat = round2(prevFloat + floatDelta);

  if (nextCash < 0) {
    return res.status(400).json({
      error: `Insufficient physical cash (${currency} ${prevCash.toFixed(2)}) for this transaction.`,
    });
  }
  if (nextFloat < 0) {
    return res.status(400).json({
      error: `Insufficient EcoCash float (${currency} ${prevFloat.toFixed(2)}) for this transaction.`,
    });
  }

  let matchedInv = null;
  if (catalogueItem || itemKey) {
    let invQuery = supabase
      .from("inventory")
      .select("*")
      .eq("agent_id", agent.id)
      .eq("currency", currency);
    if (catalogueItem) {
      invQuery = invQuery.eq("product_id", catalogueItem.id);
    } else if (itemKey) {
      invQuery = invQuery.eq("item_key", itemKey);
    }
    const { data: invList } = await invQuery;
    matchedInv = (invList || [])[0] || null;
    if (matchedInv && Number(matchedInv.current_stock) < quantity) {
      return res.status(400).json({
        error: `Insufficient stock for ${matchedInv.label} (available: ${matchedInv.current_stock}, requested: ${quantity}).`,
      });
    }
  }

  const { data: tx, error } = await supabase
    .from("transactions")
    .insert({
      agent_id: agent.id,
      request_id: b.request_id || null,
      category,
      description: String(b.description || catalogueItem?.name || category).slice(0, 200),
      currency,
      ...calc,
      payment_method: b.payment_method || "cash",
      status: "confirmed",
      raw_ai_prompt: b.raw_ai_prompt || null,
      occurred_at: b.occurred_at || new Date().toISOString(),
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  // Record immutable price & cost snapshot in transaction_items
  if (catalogueItem || matchedInv) {
    await supabase.from("transaction_items").insert({
      transaction_id: tx.id,
      product_id: catalogueItem?.id || matchedInv?.product_id || null,
      item_type: catalogueItem?.item_type || matchedInv?.item_type || category,
      item_key: catalogueItem?.item_key || matchedInv?.item_key || itemKey || category,
      currency,
      quantity,
      unit_cost: round2(unitCost / quantity),
      unit_price: round2(amountReceived / quantity),
      line_profit: calc.product_profit,
    });
  }

  const { error: balErr } = await supabase.from("financial_balances").upsert(
    {
      agent_id: agent.id,
      currency,
      physical_cash: nextCash,
      ecocash_float: nextFloat,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "agent_id,currency" }
  );

  if (balErr) {
    await supabase.from("transactions").delete().eq("id", tx.id);
    return res.status(500).json({ error: balErr.message });
  }

  await supabase.from("balance_ledger").insert({
    agent_id: agent.id,
    transaction_id: tx.id,
    currency,
    entry_type: ["cash_in", "cash_out", "airtime_sale"].includes(category)
      ? category
      : "service_fee",
    cash_delta: cashDelta,
    float_delta: floatDelta,
    resulting_cash: nextCash,
    resulting_float: nextFloat,
    note: tx.description,
  });

  if (matchedInv) {
    const nextStock = round2(Number(matchedInv.current_stock) - quantity);
    const { error: invErr } = await supabase
      .from("inventory")
      .update({
        current_stock: nextStock,
        updated_at: new Date().toISOString(),
      })
      .eq("id", matchedInv.id);

    if (invErr) {
      // Compensate balance & transaction if inventory deduction fails
      await supabase.from("financial_balances").upsert(
        {
          agent_id: agent.id,
          currency,
          physical_cash: prevCash,
          ecocash_float: prevFloat,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "agent_id,currency" }
      );
      await supabase.from("transactions").delete().eq("id", tx.id);
      return res.status(500).json({ error: invErr.message });
    }

    await supabase.from("stock_movements").insert({
      agent_id: agent.id,
      product_id: matchedInv.product_id,
      inventory_id: matchedInv.id,
      transaction_id: tx.id,
      movement_type: "sale",
      quantity_delta: -quantity,
      resulting_stock: nextStock,
      reference_note: tx.description,
    });
  }

  await supabase.from("audit_logs").insert({
    actor_role: "agent",
    actor_id: agent.id,
    action: "create_transaction",
    entity_type: "transaction",
    entity_id: String(tx.id),
    details: {
      category,
      currency,
      principalAmount,
      amountReceived,
      productId: catalogueItem?.id || matchedInv?.product_id || null,
    },
  });

  if (idempotencyKey) {
    seenIdempotencyKeys.set(`${agent.id}:${idempotencyKey}`, {
      ts: Date.now(),
      transaction: tx,
    });
  }

  res.json({ ok: true, transaction: tx });
});

// ---------- Pricing, Services & Inventory Management ----------
app.post("/api/agent/products-services", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const kind = ["product", "service"].includes(b.kind) ? b.kind : "product";
  const itemType = [
    "airtime",
    "sim_card",
    "product",
    "service",
    "line_reg",
    "line_replace",
    "cash_in",
    "cash_out",
    "airtime_wholesale",
  ].includes(b.item_type)
    ? b.item_type
    : kind === "service"
    ? "service"
    : "product";

  const name = String(b.name || b.label || "").trim().slice(0, 100);
  const itemKey = normalizeItemKey(b.item_key || name, itemType, name);
  const description = String(b.description || "").trim().slice(0, 250) || null;
  const currency = ["USD", "ZiG"].includes(b.currency) ? b.currency : "USD";
  const unitCost = round2(b.unit_cost ?? b.cost_price ?? 0);
  const sellPrice = round2(b.sell_price ?? 0);
  const isActive = b.is_active !== undefined ? Boolean(b.is_active) : true;

  if (!name || !itemKey) {
    return res.status(400).json({ error: "Product or service name is required." });
  }
  if (unitCost < 0 || sellPrice < 0) {
    return res.status(400).json({ error: "Unit cost and selling price must be non-negative." });
  }

  const productId = String(b.id || "").trim() || buildProductId(agent.id, itemType, itemKey, currency);

  const { data: saved, error } = await supabase
    .from("products_services")
    .upsert(
      {
        id: productId,
        agent_id: agent.id,
        kind,
        item_type: itemType,
        item_key: itemKey,
        name,
        description,
        currency,
        unit_cost: unitCost,
        sell_price: sellPrice,
        is_active: isActive,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    )
    .select()
    .single();

  if (error) {
    return res.status(400).json({ error: error.message });
  }

  // Ensure a zero-balance inventory row exists for physical products (never mutating existing stock)
  if (kind === "product" && ["airtime", "sim_card", "product"].includes(itemType)) {
    await supabase
      .from("inventory")
      .upsert(
        {
          agent_id: agent.id,
          product_id: saved.id,
          item_type: itemType,
          item_key: saved.item_key,
          label: saved.name,
          currency: saved.currency,
          initial_stock: 0,
          current_stock: 0,
          alert_threshold_pct: 25,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "agent_id,product_id", ignoreDuplicates: true }
      );
  }

  res.json({ ok: true, item: saved });
});

app.get("/api/agent/stock-movements", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const productId = String(req.query.productId || "").trim();
  let query = supabase
    .from("stock_movements")
    .select("*")
    .eq("agent_id", agent.id)
    .order("created_at", { ascending: false })
    .limit(150);

  if (productId) {
    query = query.eq("product_id", productId);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ movements: data || [] });
});

app.post("/api/agent/pricing", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};

  if (Array.isArray(b.services)) {
    for (const s of b.services) {
      if (SERVICES.includes(s.service_code)) {
        await supabase.from("agent_services").upsert(
          {
            agent_id: agent.id,
            service_code: s.service_code,
            enabled: Boolean(s.enabled),
          },
          { onConflict: "agent_id,service_code" }
        );
      }
    }
  }

  if (Array.isArray(b.pricing)) {
    for (const p of b.pricing) {
      const itemType = ["service", "airtime_denomination", "sim_card"].includes(
        p.item_type
      )
        ? p.item_type
        : "service";
      const itemKey = String(p.item_key || "").trim();
      if (!itemKey) continue;
      const currency = ["USD", "ZiG"].includes(p.currency)
        ? p.currency
        : "USD";
      const costPrice = round2(p.cost_price);
      const sellPrice = round2(p.sell_price);
      if (costPrice < 0 || sellPrice < 0) {
        return res
          .status(400)
          .json({ error: "Prices cannot be negative." });
      }

      await supabase.from("agent_pricing").upsert(
        {
          agent_id: agent.id,
          item_type: itemType,
          item_key: itemKey,
          currency,
          cost_price: costPrice,
          sell_price: sellPrice,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "agent_id,item_type,item_key,currency" }
      );
    }
  }

  res.json({ ok: true });
});

app.post("/api/agent/inventory", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const requestedProductId = String(b.product_id || "").trim();
  const movementType = ["stock_in", "adjustment", "opening"].includes(b.movement_type)
    ? b.movement_type
    : "stock_in";
  const deltaQty = round2(b.quantity_received ?? b.delta_qty ?? b.current_stock ?? 0);
  const referenceNote = String(b.reference_note || b.note || "").trim().slice(0, 200) || null;
  const alertThresholdPct = Math.min(
    95,
    Math.max(1, Number(b.alert_threshold_pct) || 25)
  );

  if (!requestedProductId) {
    return res
      .status(400)
      .json({ error: "Select a configured product from Products & Services first." });
  }
  if (!Number.isFinite(deltaQty) || deltaQty <= 0) {
    return res
      .status(400)
      .json({ error: "Enter a valid positive quantity received." });
  }

  // Verify product belongs to the authenticated agent
  const { data: product, error: prodErr } = await supabase
    .from("products_services")
    .select("*")
    .eq("id", requestedProductId)
    .eq("agent_id", agent.id)
    .single();

  if (prodErr || !product) {
    return res
      .status(404)
      .json({ error: "Selected product was not found for your account." });
  }

  const invItemType = ["airtime", "sim_card", "product"].includes(product.item_type)
    ? product.item_type
    : "product";

  const { data: existingInv } = await supabase
    .from("inventory")
    .select("*")
    .eq("agent_id", agent.id)
    .eq("product_id", product.id)
    .maybeSingle();

  const prevStock = existingInv ? round2(existingInv.current_stock) : 0;
  const nextStock = round2(prevStock + deltaQty);
  const nextInitial = existingInv
    ? Math.max(round2(existingInv.initial_stock), nextStock)
    : nextStock;

  const { data: inv, error } = await supabase
    .from("inventory")
    .upsert(
      {
        ...(existingInv ? { id: existingInv.id } : {}),
        agent_id: agent.id,
        product_id: product.id,
        item_type: invItemType,
        item_key: product.item_key,
        label: product.name,
        currency: product.currency,
        initial_stock: nextInitial,
        current_stock: nextStock,
        alert_threshold_pct: existingInv
          ? b.alert_threshold_pct !== undefined
            ? alertThresholdPct
            : existingInv.alert_threshold_pct
          : alertThresholdPct,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "agent_id,product_id" }
    )
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  const { data: movement } = await supabase
    .from("stock_movements")
    .insert({
      agent_id: agent.id,
      product_id: product.id,
      inventory_id: inv.id,
      movement_type: movementType,
      quantity_delta: deltaQty,
      resulting_stock: nextStock,
      reference_note: referenceNote || `Stock received (${product.name})`,
    })
    .select()
    .single();

  res.json({ ok: true, item: inv, movement });
});

// ---------- Opening Balances, Reconciliation & Expenses ----------
app.post("/api/agent/balances", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const currency = ["USD", "ZiG"].includes(b.currency) ? b.currency : "USD";
  const physicalCash = round2(b.physical_cash);
  const ecocashFloat = round2(b.ecocash_float);
  const entryType = b.entry_type === "opening" ? "opening" : "reconciliation";

  if (physicalCash < 0 || ecocashFloat < 0) {
    return res
      .status(400)
      .json({ error: "Balances cannot be negative." });
  }

  await supabase.from("financial_balances").upsert(
    {
      agent_id: agent.id,
      currency,
      physical_cash: physicalCash,
      ecocash_float: ecocashFloat,
      last_reconciled_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "agent_id,currency" }
  );

  await supabase.from("balance_ledger").insert({
    agent_id: agent.id,
    currency,
    entry_type: entryType,
    cash_delta: physicalCash,
    float_delta: ecocashFloat,
    resulting_cash: physicalCash,
    resulting_float: ecocashFloat,
    note: String(
      b.note ||
        (entryType === "opening"
          ? "Opening balance recorded"
          : "Balance reconciled")
    ).slice(0, 140),
  });

  res.json({ ok: true });
});

app.post("/api/agent/expenses", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const amount = round2(b.amount);
  if (amount <= 0) {
    return res
      .status(400)
      .json({ error: "Expense amount must be greater than zero." });
  }

  const currency = ["USD", "ZiG"].includes(b.currency) ? b.currency : "USD";
  const category = String(b.category || "Operations").trim().slice(0, 60) || "Operations";
  const note = String(b.note || "").trim().slice(0, 160);
  const incurredAt =
    b.incurred_at && !Number.isNaN(new Date(b.incurred_at).getTime())
      ? new Date(b.incurred_at).toISOString()
      : new Date().toISOString();

  const { data: exp, error } = await supabase
    .from("expenses")
    .insert({
      agent_id: agent.id,
      category,
      amount,
      currency,
      note,
      incurred_at: incurredAt,
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  res.json({ ok: true, expense: exp });
});

// ---------- CAIMEx AI Financial Report & Expense Assistant (All-Time Records) ----------
app.post("/api/agent/ai-report", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  const b = req.body || {};
  const prompt = String(b.prompt || "").trim().slice(0, 500);
  if (!prompt) {
    return res.status(400).json({
      error: "Please enter a question or expense description.",
    });
  }

  let allRecords;
  try {
    allRecords = await fetchAllAgentFinancialRecords(agent.id);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  // Default to ALL-TIME records across the agent's complete history
  const allTimeSummary = aggregateFinancialRecords(
    allRecords.transactions,
    allRecords.expenses,
    {}
  );

  // Detect optional period keywords so deterministic backend can also compute a filtered slice if asked
  const lower = prompt.toLowerCase();
  const now = new Date();
  let filterOptions = {};
  let detectedPeriod = "All-Time";

  const monthNames = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
  ];
  const matchedMonthIdx = monthNames.findIndex((m) => lower.includes(m));
  if (/today/.test(lower)) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    filterOptions = { from: start.toISOString(), to: now.toISOString() };
    detectedPeriod = `Today (${start.toISOString().slice(0, 10)})`;
  } else if (/yesterday/.test(lower)) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999);
    filterOptions = { from: start.toISOString(), to: end.toISOString() };
    detectedPeriod = `Yesterday (${start.toISOString().slice(0, 10)})`;
  } else if (/last\s+week/.test(lower)) {
    const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    filterOptions = { from: start.toISOString(), to: now.toISOString() };
    detectedPeriod = "Last 7 Days";
  } else if (/this\s+month/.test(lower)) {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    filterOptions = { from: start.toISOString(), to: now.toISOString() };
    detectedPeriod = `${now.toLocaleString("en", { month: "long", year: "numeric" })}`;
  } else if (/this\s+year/.test(lower)) {
    const start = new Date(now.getFullYear(), 0, 1);
    filterOptions = { from: start.toISOString(), to: now.toISOString() };
    detectedPeriod = `Year ${now.getFullYear()}`;
  } else if (matchedMonthIdx >= 0) {
    const yearMatch = lower.match(/\b(20\d{2})\b/);
    const yr = yearMatch ? Number(yearMatch[1]) : now.getFullYear();
    const start = new Date(yr, matchedMonthIdx, 1);
    const end = new Date(yr, matchedMonthIdx + 1, 0, 23, 59, 59, 999);
    filterOptions = { from: start.toISOString(), to: end.toISOString() };
    detectedPeriod = `${start.toLocaleString("en", { month: "long" })} ${yr}`;
  }

  const periodSummary = aggregateFinancialRecords(
    allRecords.transactions,
    allRecords.expenses,
    filterOptions
  );

  // Heuristic check if prompt is clearly an expense entry
  const looksLikeExpense =
    /^\s*(i\s+spent|spent|record|add|log|paid)\b/i.test(prompt) &&
    !/\b(how\s+much|what\s+is|what\s+were|compare|show)\b/i.test(prompt);

  let aiResult;
  try {
    aiResult = await aiJson(
      P_REPORT_ASSISTANT,
      JSON.stringify({
        todayDate: now.toISOString().slice(0, 10),
        userPrompt: prompt,
        detectedPeriod,
        periodSummary: periodSummary.byCurrency,
        allTimeSummary: allTimeSummary.byCurrency,
      })
    );
  } catch (err) {
    if (KEY) {
      return res.status(502).json({
        error: `CAIMEx AI reporting assistant is currently unavailable: ${err.message}`,
      });
    }

    // Deterministic fallback only when CAIMEX_API_KEY is unset
    if (looksLikeExpense) {
      const amtMatch = prompt.match(/\$?\s*(\d+(?:\.\d+)?)/);
      const currency = /zig|zwg/i.test(prompt) ? "ZiG" : "USD";
      const amount = amtMatch ? round2(Number(amtMatch[1])) : null;
      const missing = amount && amount > 0 ? [] : ["amount"];
      aiResult = {
        intent: "expense_entry",
        period_label: detectedPeriod,
        answer:
          missing.length === 0
            ? `Prepared an expense draft for ${currency} ${amount.toFixed(2)}. Please review and confirm before saving.`
            : "Please specify a valid expense amount before saving.",
        expense_draft: {
          description: prompt,
          category: /rent/i.test(prompt)
            ? "Booth Rent"
            : /data/i.test(prompt)
            ? "Mobile Data"
            : /transport|taxi|bus/i.test(prompt)
            ? "Transport"
            : "Operations",
          amount,
          currency,
          expense_date: /yesterday/i.test(prompt)
            ? new Date(now.getTime() - 86400000).toISOString().slice(0, 10)
            : now.toISOString().slice(0, 10),
          missing_fields: missing,
        },
      };
    } else {
      const usd = periodSummary.byCurrency.USD || {};
      const zig = periodSummary.byCurrency.ZiG || {};
      aiResult = {
        intent: "report_query",
        period_label: detectedPeriod,
        answer:
          `Period: ${detectedPeriod} (from ${allRecords.transactions.length} total confirmed transactions & ${allRecords.expenses.length} expenses). ` +
          `USD — Cash-In: $${(usd.cashInVolume || 0).toFixed(2)}, Cash-Out: $${(usd.cashOutVolume || 0).toFixed(2)}, ` +
          `Commission: $${(usd.commissionEarned || 0).toFixed(2)}, Airtime Profit: $${(usd.airtimeProfit || 0).toFixed(2)}, ` +
          `Service Rev: $${(usd.serviceRevenue || 0).toFixed(2)}, Expenses: $${(usd.operatingExpenses || 0).toFixed(2)}, ` +
          `Net Profit: $${(usd.netProfitAfterExpenses || 0).toFixed(2)}. ` +
          `ZiG — Commission: ZiG ${(zig.commissionEarned || 0).toFixed(2)}, Expenses: ZiG ${(zig.operatingExpenses || 0).toFixed(2)}, ` +
          `Net Profit: ZiG ${(zig.netProfitAfterExpenses || 0).toFixed(2)}.`,
        expense_draft: null,
      };
    }
  }

  res.json({
    ok: true,
    intent: aiResult.intent === "expense_entry" ? "expense_entry" : "report_query",
    periodLabel: aiResult.period_label || detectedPeriod,
    answer: aiResult.answer || "",
    expenseDraft: aiResult.expense_draft || null,
    summary: periodSummary.byCurrency,
    allTimeSummary: allTimeSummary.byCurrency,
    recordsCount: {
      transactions: allRecords.transactions.length,
      expenses: allRecords.expenses.length,
    },
  });
});

app.post("/api/agent/reports/export-csv", async (req, res) => {
  const agent = await authenticateAgentRequest(req, res);
  if (!agent) return;

  try {
    const allRecords = await fetchAllAgentFinancialRecords(agent.id);
    const escapeCsv = (v) => {
      const s = String(v ?? "");
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const lines = [
      [
        "Record_Type",
        "Date_ISO",
        "Category",
        "Description",
        "Currency",
        "Principal",
        "Amount_Received",
        "Commission",
        "IMTT_Separate",
        "Product_Profit",
        "Expense_Amount",
        "Net_Agent_Earnings",
      ].join(","),
    ];

    for (const t of allRecords.transactions) {
      lines.push(
        [
          "transaction",
          escapeCsv(new Date(t.occurred_at).toISOString()),
          escapeCsv(t.category),
          escapeCsv(t.description),
          escapeCsv(t.currency),
          t.principal_amount,
          t.amount_received,
          t.commission_amount,
          t.imtt_amount,
          t.product_profit,
          0,
          t.net_agent_earnings,
        ].join(",")
      );
    }

    for (const e of allRecords.expenses) {
      lines.push(
        [
          "expense",
          escapeCsv(new Date(e.incurred_at).toISOString()),
          escapeCsv(e.category),
          escapeCsv(e.note || e.category),
          escapeCsv(e.currency),
          0,
          0,
          0,
          0,
          0,
          e.amount,
          round2(-Number(e.amount || 0)),
        ].join(",")
      );
    }

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.send(lines.join("\n"));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

if (process.env.NODE_ENV !== "test") {
  app.listen(PORT, () => {
    console.log(
      `GREP Services v7 running on port ${PORT} | Supabase: ${
        SUPABASE_URL ? "CONFIGURED" : "MISSING"
      } | CAIMEx: ${KEY ? "ACTIVE (" + MODEL + ")" : "FALLBACK"}`
    );
  });
}

export default app;
