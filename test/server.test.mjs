import test from "node:test";
import assert from "node:assert/strict";
import { createLotteryServer } from "../server.mjs";

async function withServer(options, run) {
  const server = createLotteryServer(options);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const base = "http://127.0.0.1:" + server.address().port;
  try { await run(base); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test("estado pendiente antes del sorteo sin llamada externa", async () => {
  let calls = 0;
  await withServer({ clock: () => Date.parse("2026-12-21T20:00:00+01:00"), provider: async () => { calls++; } }, async base => {
    const response = await fetch(base + "/api/check?numbers=00123");
    const {results} = await response.json();
    assert.equal(response.status, 200);
    assert.equal(results[0].number, "00123");
    assert.equal(results[0].state, "pending");
    assert.equal(results[0].prizePerTicket, null);
    assert.equal(calls, 0);
  });
});

test("valida lista y rutas desconocidas", async () => {
  await withServer({}, async base => {
    assert.equal((await fetch(base + "/api/check?numbers=12")).status, 400);
    assert.equal((await fetch(base + "/api/check")).status, 400);
    assert.equal((await fetch(base + "/.git/config")).status, 404);
    assert.equal((await fetch(base + "/api/health", {method:"POST"})).status, 405);
    assert.equal((await (await fetch(base + "/api/health")).json()).drawDate, "2026-12-22");
  });
});

test("agrupa duplicados y reutiliza caché", async () => {
  let calls = 0;
  const provider = async number => {
    calls++;
    return {number,state:"prize",prizePerTicket:120,provisional:true};
  };
  await withServer({ clock: () => Date.parse("2026-12-22T12:00:00+01:00"), provider }, async base => {
    const {results} = await (await fetch(base + "/api/check?numbers=00123,00123,00456")).json();
    assert.equal(results.length, 2);
    assert.equal(results[0].prizePerTicket, 120);
    await fetch(base + "/api/check?numbers=00123");
    assert.equal(calls, 2);
  });
});

test("preserva datos anteriores si falla una actualización", async () => {
  let now = Date.parse("2026-12-22T12:00:00+01:00");
  let down = false;
  const provider = async number => down
    ? {number,state:"unavailable",prizePerTicket:null}
    : {number,state:"prize",prizePerTicket:100,provisional:true};
  await withServer({clock:()=>now,provider}, async base => {
    await fetch(base + "/api/check?numbers=00123");
    down = true;
    now += 60_001;
    const {results} = await (await fetch(base + "/api/check?numbers=00123")).json();
    assert.equal(results[0].stale,true);
    assert.equal(results[0].prizePerTicket,100);
  });
});

test("prioriza la fuente pública y ofrece resumen sin números",async()=>{
  const feed={snapshot:async()=>({state:"ready",status:1,source:"RTVE",majors:{numero1:"00123"},prizes:{"00123":400000},updatedAt:"2026-12-22T10:00:00+01:00"})};
  await withServer({clock:()=>Date.parse("2026-12-22T12:00:00+01:00"),feed,provider:async()=>{throw new Error("No debe usarse");}},async base=>{
    const {results,summary}=await (await fetch(base+"/api/check?numbers=00123,12345")).json();
    assert.equal(results[0].prizePerTicket,400000);
    assert.equal(results[1].state,"no_prize_yet");
    assert.equal(summary.majors.numero1,"00123");
    const response=await fetch(base+"/api/check?summary=1");
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).results,[]);
    assert.equal((await fetch(base+"/lottery-data.js")).status,200);
  });
});
