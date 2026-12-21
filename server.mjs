import http from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { fetchElPais, fetchElPaisSummary, normalizeNumber } from "./src/elpais.mjs";
import { createCommunityClient, checkSnapshot, majorMeta, DRAW_START } from "./lottery-data.js";

const DRAW_DATE = "2026-12-22";
const CACHE_MS = 60_000;
const FAILURE_CACHE_MS = 30_000;

const staticFiles = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/lottery-data.js", ["lottery-data.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/assets/winter.png", ["assets/winter.png", "image/png"]],
]);

export function createLotteryHandler({ provider = fetchElPais, clock = Date.now, feed = provider === fetchElPais ? createCommunityClient({clock}) : null, summaryProvider = provider === fetchElPais ? fetchElPaisSummary : null } = {}) {
  const cache = new Map();
  const inFlight = new Map();
  const queue = [];
  let active = 0;

  async function limitedProvider(number) {
    if (active >= 3) await new Promise(resolve => queue.push(resolve));
    active++;
    try { return await provider(number); }
    finally { active--; queue.shift()?.(); }
  }

  async function check(number) {
    if (clock() < DRAW_START) return {
      number, state: "pending", prizePerTicket: null, provisional: true,
      source: "Calendario", updatedAt: null
    };
    const previous = cache.get(number);
    if (previous && clock() - previous.fetchedAt < previous.ttl) return previous.value;
    if (inFlight.has(number)) return inFlight.get(number);

    const job = (async () => {
      let result;
      try { result = await limitedProvider(number); }
      catch { result = { number, state: "unavailable", prizePerTicket: null, provisional: true, source: "El País" }; }
      const failed = result.state === "unavailable";
      const previousValid = previous?.lastValid;
      const isValid = !failed && result.state !== "pending";
      const value = (failed || result.state === "pending") && previousValid
        ? { ...previousValid, stale: true, provisional: true, warning: "Última consulta no disponible. Datos anteriores." }
        : { ...result, stale: false };
      if (cache.size >= 500 && !cache.has(number)) cache.delete(cache.keys().next().value);
      cache.set(number, { value, lastValid: isValid ? result : previousValid, fetchedAt: clock(), ttl: failed ? FAILURE_CACHE_MS : CACHE_MS });
      return value;
    })().finally(() => inFlight.delete(number));
    inFlight.set(number, job);
    return job;
  }

  let lastSummary=null, summaryAt=0, summaryJob=null;
  async function legacySummary(){
    if(!summaryProvider)return {state:"unavailable",majors:{},source:"El País"};
    if(lastSummary&&clock()-summaryAt<60000)return lastSummary;
    if(summaryJob)return summaryJob;
    summaryJob=summaryProvider().then(value=>{
      if(value.state==="unavailable"&&lastSummary?.state==="ready")lastSummary={...lastSummary,stale:true};
      else lastSummary=value;
      summaryAt=clock();return lastSummary;
    }).catch(()=>({state:"unavailable",majors:{},source:"El País"})).finally(()=>{summaryJob=null;});
    return summaryJob;
  }
  async function liveChecks(numbers){
    if(clock()<DRAW_START){
      const results=await Promise.all(numbers.map(check));
      return {results,summary:{state:"pending",status:0,majors:{},source:"Calendario",updatedAt:null}};
    }
    if(feed){
      try{
        const snapshot=await feed.snapshot();
        if(snapshot.state==="ready"||snapshot.state==="pending"){
          return {results:checkSnapshot(snapshot,numbers),summary:majorMeta(snapshot)};
        }
      }catch{/* La fuente independiente puede fallar. Intentar el adaptador antiguo. */}
    }
    const summaryPromise=legacySummary();
    // Una primera comprobación detecta caídas generales y evita 40 peticiones fallidas.
    const first=numbers.length?await check(numbers[0]):null;
    let rest=[];
    if(first?.state==="unavailable"&&!first.stale){
      rest=numbers.slice(1).map(number=>{
        const old=cache.get(number)?.lastValid;
        return old?{...old,stale:true,provisional:true}:{number,state:"unavailable",prizePerTicket:null,source:"El País",provisional:true};
      });
    }else rest=await Promise.all(numbers.slice(1).map(check));
    const summary=await summaryPromise;
    return {results:first?[first,...rest]:[],summary};
  }

  function json(response, status, data) {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    response.end(JSON.stringify(data));
  }

  return async (request, response) => {
    try {
      if (request.method !== "GET") return json(response, 405, { error: "Método no permitido" });
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/health") {
        return json(response, 200, { ok: true, drawDate: DRAW_DATE, serverTime: new Date(clock()).toISOString() });
      }
      if (url.pathname === "/api/check") {
        const input = url.searchParams.get("numbers") || "";
        const rawNumbers = input ? input.split(",") : [];
        if ((!rawNumbers.length && url.searchParams.get("summary") !== "1") || rawNumbers.length > 40 || !rawNumbers.every(n => /^\d{5}$/.test(n))) {
          return json(response, 400, { error: "Indica entre 1 y 40 números de cinco cifras separados por comas" });
        }
        const numbers = [...new Set(rawNumbers.map(normalizeNumber))];
        if (inFlight.size > 80) return json(response, 503, { error: "Servidor ocupado. Reintenta más tarde." });
        const {results,summary}=await liveChecks(numbers);
        return json(response, 200, { drawDate: DRAW_DATE, serverTime: new Date(clock()).toISOString(), results, summary });
      }
      const asset = staticFiles.get(url.pathname);
      if (!asset) return json(response, 404, { error: "Ruta no encontrada" });
      try {
        const body = await readFile(new URL(asset[0], import.meta.url));
        response.writeHead(200, {
          "Content-Type": asset[1],
          "Content-Length": body.length,
          "Cache-Control": "no-cache",
          "X-Content-Type-Options": "nosniff"
        });
        response.end(body);
      } catch {
        json(response, 404, { error: "Archivo no encontrado" });
      }
    } catch {
      json(response, 500, { error: "Error interno" });
    }
  };
}

export function createLotteryServer(options) {
  return http.createServer(createLotteryHandler(options));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  createLotteryServer().listen(port, host, () => {
    console.log("Dashboard de Navidad 2026: http://" + host + ":" + port);
  });
}
