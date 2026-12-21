import test from "node:test";
import assert from "node:assert/strict";
import { parseElPais, fetchElPais, participationPrize, normalizeNumber } from "../src/elpais.mjs";

const now = Date.parse("2026-12-22T13:00:00+01:00");
const timestamp = now / 1000;
const payload = (overrides = {}) => "busqueda=" + JSON.stringify({
  numero: 123, premio: 0, timestamp, status: 1, error: 0, ...overrides
});

test("conserva ceros iniciales", () => assert.equal(normalizeNumber("00123"), "00123"));
test("error de origen nunca se interpreta como cero", () =>
  assert.throws(() => parseElPais('busqueda={"error":1}', "00123", now)));
test("distingue sorteo pendiente", () =>
  assert.equal(parseElPais('info={"status":0,"error":0}', "00123", now).state, "pending"));
test("cero durante el sorteo es provisional", () =>
  assert.equal(parseElPais(payload(), "00123", now).state, "no_prize_yet"));
test("cero definitivo con estado 4", () =>
  assert.equal(parseElPais(payload({status:4}), "00123", now).state, "no_prize"));
test("premio acumulado de 120 euros", () => {
  const result = parseElPais(payload({premio:120}), "00123", now);
  assert.equal(result.prizePerTicket, 120);
  assert.equal(result.provisional, true);
});
test("rechaza datos de 2025 y número incorrecto", () => {
  assert.throws(() => parseElPais(payload({timestamp:Date.parse("2025-12-22T13:00:00+01:00")/1000}), "00123", now));
  assert.throws(() => parseElPais(payload({numero:456}), "00123", now));
});
test("participaciones: medio décimo y cuatro décimos", () => {
  assert.equal(participationPrize(100, 1000), 5000);
  assert.equal(participationPrize(400000, 8000), 160000000);
  assert.equal(participationPrize(null, 2000), null);
});
test("HTTP bloqueado o respuesta inválida conserva premio desconocido", async () => {
  for (const fetchImpl of [async () => ({ok:false,status:403}), async () => ({ok:true,text:async ()=>'busqueda={"error":1}'})]) {
    const result = await fetchElPais("00123", {fetchImpl, now});
    assert.equal(result.state, "unavailable");
    assert.equal(result.prizePerTicket, null);
  }
});
