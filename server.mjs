import http from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { fetchElPais, normalizeNumber } from "./src/elpais.mjs";

const DRAW_DATE = "2026-12-22";
const DRAW_START = Date.parse("2026-12-22T00:00:00+01:00");
const CACHE_MS = 60_000;
const FAILURE_CACHE_MS = 30_000;

const staticFiles = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/assets/winter.png", ["assets/winter.png", "image/png"]],
]);

export function createLotteryHandler({ provider = fetchElPais, clock = Date.now } = {}) {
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
        const rawNumbers = input.split(",");
        if (rawNumbers.length > 40 || !rawNumbers.every(n => /^\d{5}$/.test(n))) {
          return json(response, 400, { error: "Indica entre 1 y 40 números de cinco cifras separados por comas" });
        }
        const numbers = [...new Set(rawNumbers.map(normalizeNumber))];
        if (inFlight.size > 80) return json(response, 503, { error: "Servidor ocupado. Reintenta más tarde." });
        const results = await Promise.all(numbers.map(check));
        return json(response, 200, { drawDate: DRAW_DATE, serverTime: new Date(clock()).toISOString(), results });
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
