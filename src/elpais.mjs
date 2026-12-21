// El País es una fuente periodística, no el listado oficial de cobro.
const BASE = "https://api.elpais.com/ws/LoteriaNavidadPremiados";
const DRAW_START = Date.parse("2026-12-22T00:00:00+01:00");

export function normalizeNumber(value) {
  const number = String(value).trim();
  if (!/^\d{1,5}$/.test(number)) throw new Error("Número inválido");
  return number.padStart(5, "0");
}

export function parseElPais(raw, number, now = Date.now()) {
  const requested = normalizeNumber(number);
  const text = raw.trim().replace(/^(?:busqueda|premios|info)\s*=\s*/, "").replace(/;\s*$/, "");
  const data = JSON.parse(text);
  if (!data || data.error !== 0) throw new Error("La fuente no ha devuelto un resultado válido");
  const status = data.status;
  if (!Number.isInteger(status) || status < 0 || status > 4) throw new Error("Estado de sorteo desconocido");
  if (status === 0) return { number: requested, state: "pending", prizePerTicket: null, provisional: true };
  if (data.numero == null || normalizeNumber(data.numero) !== requested) throw new Error("Número de respuesta incorrecto");
  const timestamp = Number(data.timestamp) * 1000;
  if (!Number.isFinite(timestamp) || timestamp < DRAW_START || timestamp > now + 120000) {
    throw new Error("Fecha de resultados no válida para Navidad 2026");
  }
  if (typeof data.premio !== "number" && (typeof data.premio !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(data.premio))) {
    throw new Error("Premio ausente o inválido");
  }
  const prize = Number(data.premio);
  if (!Number.isFinite(prize) || prize < 0) throw new Error("Premio inválido");
  return {
    number: requested,
    state: prize > 0 ? "prize" : status === 4 ? "no_prize" : "no_prize_yet",
    prizePerTicket: prize,
    provisional: status !== 4,
    status,
    updatedAt: new Date(timestamp).toISOString()
  };
}

export async function fetchElPais(number, { fetchImpl = fetch, now = Date.now() } = {}) {
  const requested = normalizeNumber(number);
  try {
    const url = new URL(BASE);
    url.searchParams.set("n", requested);
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(10000), cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return { ...parseElPais(await response.text(), requested, now), source: "El País" };
  } catch (error) {
    return { number: requested, state: "unavailable", prizePerTicket: null, provisional: true, source: "El País", error: error.message };
  }
}

// Importes en céntimos para no acumular errores de redondeo.
export function participationPrize(prizePerTicket, playedCents) {
  if (prizePerTicket === null) return null;
  if (!Number.isFinite(prizePerTicket) || prizePerTicket < 0 ||
      !Number.isSafeInteger(playedCents) || playedCents < 0) throw new Error("Importe inválido");
  return Math.round(prizePerTicket * playedCents / 20);
}
