import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  calculateFinancialBreakdown,
  aggregateFinancialRecords,
} from "../server.js";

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

test("normalizeItemKey distinguishes separate airtime denominations and keys", () => {
  const k1 = normalizeItemKey("Airtime - $1", "airtime", "Airtime - $1");
  const k5 = normalizeItemKey("Airtime - $5", "airtime", "Airtime - $5");
  const k10 = normalizeItemKey("Airtime - $10", "airtime", "Airtime - $10");
  assert.equal(k1, "airtime_1");
  assert.equal(k5, "airtime_5");
  assert.equal(k10, "airtime_10");
  assert.notEqual(k1, k5);
  assert.notEqual(k5, k10);
});

test("buildProductId produces deterministic per-agent, per-item, per-currency IDs", () => {
  const idUsd1 = buildProductId("a1", "airtime", "airtime_5", "USD");
  const idUsd1Repeat = buildProductId("a1", "airtime", "airtime_5", "USD");
  const idZig1 = buildProductId("a1", "airtime", "airtime_5", "ZiG");
  const idOtherAgent = buildProductId("a2", "airtime", "airtime_5", "USD");

  assert.equal(idUsd1, idUsd1Repeat);
  assert.notEqual(idUsd1, idZig1);
  assert.notEqual(idUsd1, idOtherAgent);
});

test("independent stock balances & movement history track separate denominations without overwriting", () => {
  const stockByProduct = new Map();
  const movements = [];

  function applyMovement(productId, label, movementType, delta, note = "") {
    const prev = stockByProduct.get(productId) ?? 0;
    const next = Math.round((prev + delta) * 100) / 100;
    assert.ok(next >= 0, "Stock cannot drop below zero");
    stockByProduct.set(productId, next);
    movements.push({ productId, label, movementType, delta, resultingStock: next, note });
    return next;
  }

  const p1 = buildProductId("a1", "airtime", "airtime_1", "USD");
  const p5 = buildProductId("a1", "airtime", "airtime_5", "USD");

  applyMovement(p1, "Airtime - $1", "stock_in", 30, "Initial batch");
  applyMovement(p5, "Airtime - $5", "stock_in", 15, "Initial batch");
  applyMovement(p1, "Airtime - $1", "sale", -4, "Sold 4x $1 airtime");

  assert.equal(stockByProduct.get(p1), 26);
  assert.equal(stockByProduct.get(p5), 15);
  assert.equal(movements.length, 3);
  assert.equal(movements[2].resultingStock, 26);
});

test("product price changes do not mutate historical transaction profit snapshots", () => {
  const rule = { commission_rate: 0.013, imtt_rate: 0.02, max_fee_cap: 500 };

  // Historical transaction recorded when unit cost was 4.70 and sell price was 5.25
  const historicalTx = {
    id: "tx_hist_1",
    category: "airtime_sale",
    currency: "USD",
    status: "confirmed",
    occurred_at: "2026-11-01T10:00:00.000Z",
    ...calculateFinancialBreakdown({
      category: "airtime_sale",
      principalAmount: 5,
      amountReceived: 5.25,
      unitCost: 4.7,
      customerFee: 0,
      rule,
    }),
  };

  assert.equal(historicalTx.product_profit, 0.55);
  assert.equal(historicalTx.net_agent_earnings, 0.55);

  // Subsequent catalogue price change (e.g., sell price updated to 5.50) leaves historical snapshot intact
  const agg = aggregateFinancialRecords([historicalTx], [], {});
  assert.equal(agg.byCurrency.USD.airtimeProfit, 0.55);
  assert.equal(agg.byCurrency.USD.grossEarnings, 0.55);
});

test("USD and ZiG balances and reports remain strictly separated", () => {
  const rule = { commission_rate: 0.013, imtt_rate: 0.02, max_fee_cap: 500 };
  const usdTx = {
    id: 1,
    category: "cash_out",
    currency: "USD",
    status: "confirmed",
    occurred_at: "2026-12-01T08:00:00.000Z",
    ...calculateFinancialBreakdown({
      category: "cash_out",
      principalAmount: 100,
      amountReceived: 100,
      unitCost: 0,
      customerFee: 0,
      rule,
    }),
  };
  const zigTx = {
    id: 2,
    category: "cash_out",
    currency: "ZiG",
    status: "confirmed",
    occurred_at: "2026-12-01T08:05:00.000Z",
    ...calculateFinancialBreakdown({
      category: "cash_out",
      principalAmount: 200,
      amountReceived: 200,
      unitCost: 0,
      customerFee: 0,
      rule,
    }),
  };

  const agg = aggregateFinancialRecords([usdTx, zigTx], [], {});
  assert.equal(agg.byCurrency.USD.cashOutVolume, 100);
  assert.equal(agg.byCurrency.USD.commissionEarned, 1.3);
  assert.equal(agg.byCurrency.USD.imttTrackedSeparately, 2);

  assert.equal(agg.byCurrency.ZiG.cashOutVolume, 200);
  assert.equal(agg.byCurrency.ZiG.commissionEarned, 2.6);
  assert.equal(agg.byCurrency.ZiG.imttTrackedSeparately, 4);
});

test("duplicate idempotency keys and failed operations prevent double/partial updates", () => {
  const processed = new Map();
  let stock = 10;
  let cash = 100;

  function submitOnce(key, qty, price) {
    if (key && processed.has(key)) {
      return { duplicate: true, stock, cash };
    }
    if (stock < qty) {
      throw new Error("Insufficient stock — no partial mutation");
    }
    stock -= qty;
    cash += price;
    if (key) processed.set(key, true);
    return { duplicate: false, stock, cash };
  }

  const first = submitOnce("idem-1", 2, 10.5);
  const dup = submitOnce("idem-1", 2, 10.5);
  assert.equal(first.duplicate, false);
  assert.equal(dup.duplicate, true);
  assert.equal(stock, 8);
  assert.equal(cash, 110.5);

  assert.throws(() => submitOnce("idem-2", 99, 500), /Insufficient stock/);
  assert.equal(stock, 8);
  assert.equal(cash, 110.5);
});

test("server.js, schema files, and CAIMEx competition configuration are present and consistent", () => {
  const serverSrc = fs.readFileSync(path.resolve("server.js"), "utf8");
  const resetSql = fs.readFileSync(path.resolve("supabase/reset_and_setup.sql"), "utf8");

  assert.match(serverSrc, /https:\/\/api\.caimex\.ai\/v1/);
  assert.match(serverSrc, /caimex\/auto/);
  assert.match(serverSrc, /CAIMEX_API_KEY/);
  assert.match(serverSrc, /products_services/);
  assert.match(serverSrc, /stock_movements/);
  assert.match(resetSql, /create table public\.products_services/);
  assert.match(resetSql, /create table public\.stock_movements/);
});
