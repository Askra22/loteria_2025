const $ = id => document.getElementById(id);
const STORE = "navidad-2026-v1";
const DRAW = "2026-12-22";
const MAX = 40;
const money = new Intl.NumberFormat("es-ES", {style:"currency",currency:"EUR"});
const eur = cents => money.format(cents / 100);
const defaults = () => ({tickets:[],manual:{},last:{}});
const validNumber = n => typeof n === "string" && /^\d{5}$/.test(n);
const validCents = v => Number.isSafeInteger(v) && v > 0 && v <= 10_000_000;
const validManual = v => Number.isSafeInteger(v) && v >= 0 && v <= 100_000_000;
const uid = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
let data = defaults();
let automatic = new Map();
let busy = false, timer, toastTimer, editingId = null, manualNumber = null;

function validateTickets(list) {
  if (!Array.isArray(list) || list.length > MAX) throw new Error("La configuración debe contener como máximo 40 participaciones.");
  return list.map(item => {
    if (!item || !validNumber(item.number) || !validCents(item.cents) ||
      (item.label != null && typeof item.label !== "string")) throw new Error("Hay una participación inválida.");
    return {id:uid(),number:item.number,cents:item.cents,label:(item.label || "").slice(0,60)};
  });
}
function validResult(r, number) {
  return r && r.number === number && ["prize","no_prize","no_prize_yet"].includes(r.state) &&
    Number.isFinite(r.prizePerTicket) && r.prizePerTicket >= 0 &&
    typeof r.updatedAt === "string" && Date.parse(r.updatedAt) >= Date.parse("2026-12-22T00:00:00+01:00");
}
try {
  const saved = JSON.parse(localStorage.getItem(STORE) || "null");
  if (saved) {
    data.tickets = validateTickets(saved.tickets);
    for(const n of Object.keys(saved.manual || {})) if(validNumber(n) && validManual(saved.manual[n])) data.manual[n] = saved.manual[n];
    for(const n of Object.keys(saved.last || {})) if(validNumber(n) && validResult(saved.last[n],n)) {
      data.last[n] = saved.last[n];
      automatic.set(n,{...saved.last[n],stale:true,provisional:true});
    }
  }
} catch { data = defaults(); }

function toast(message) {
  $("toast").textContent=message;
  $("toast").hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{$("toast").hidden=true;},3800);
}
function save() {
  try { localStorage.setItem(STORE,JSON.stringify(data)); }
  catch { toast("No se ha podido guardar en este navegador. Exporta tus números para conservarlos."); }
}
function amountToCents(value, allowZero=false) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) return null;
  const n = Math.round(Number(value)*100);
  return (allowZero ? validManual(n) : validCents(n)) ? n : null;
}
function effective(number) {
  if (Object.hasOwn(data.manual,number)) return {number,state:data.manual[number] > 0 ? "prize" : "no_prize",prizePerTicket:data.manual[number]/100,source:"Anotación manual",manual:true,provisional:true};
  return automatic.get(number) || {number,state:"pending",prizePerTicket:null,source:"Sin consultar"};
}
function prizeCents(ticket, result) {
  return typeof result.prizePerTicket === "number" && Number.isFinite(result.prizePerTicket)
    ? Math.round(result.prizePerTicket * ticket.cents / 20) : null;
}
function stateLabel(result) {
  let label = "Pendiente", color = "";
  if(result.state === "prize"){label="Premiado";color="good";}
  else if(result.state === "no_prize"){label="Sin premio";}
  else if(result.state === "no_prize_yet"){label="Sin premio aún";}
  else if(result.state === "unavailable"){label="Sin conexión";color="bad";}
  if(result.stale){label=result.state==="prize"?"Premio anterior":"Dato anterior";color=result.state==="prize"?"good":"bad";}
  if(result.manual){label=result.prizePerTicket>0?"Premio manual":"Sin premio manual";color="manual-state";}
  return {label,color};
}
function render() {
  const results = data.tickets.map(ticket=>({ticket,result:effective(ticket.number)}));
  const spent = data.tickets.reduce((acc,t)=>acc+t.cents,0);
  let known=0, total=0, winners=0, provisional=false, manual=false;
  const fragment = document.createDocumentFragment();
  for(const {ticket,result} of results){
    const prize = prizeCents(ticket,result);
    if(prize!==null){known++;total+=prize;if(prize>0)winners++;}
    if(result.provisional||result.stale)provisional=true;
    if(result.manual)manual=true;
    const node=$("ticket-template").content.firstElementChild.cloneNode(true);
    const status=stateLabel(result);
    node.classList.toggle("is-prize",prize>0);
    node.querySelector(".ticket-ref").textContent=ticket.label||"Participación";
    const chip=node.querySelector(".state");chip.textContent=status.label;if(status.color)chip.classList.add(status.color);
    node.querySelector(".ticket-number").textContent=ticket.number;
    node.querySelector(".ticket-stake").textContent=eur(ticket.cents);
    node.querySelector(".ticket-prize").textContent=prize===null?"—":eur(prize);
    let source=result.source||"Sin consultar";
    if(result.stale)source+=" · sin actualizar";
    else if(result.provisional&&!result.manual&&prize!==null)source+=" · provisional";
    node.querySelector(".ticket-source").textContent=source;
    node.querySelector(".manual").setAttribute("aria-label","Anotar premio del "+ticket.number);
    node.querySelector(".edit").setAttribute("aria-label","Editar participación del "+ticket.number);
    node.querySelector(".manual").addEventListener("click",()=>openManual(ticket.number));
    node.querySelector(".edit").addEventListener("click",()=>openTicket(ticket.id));
    fragment.append(node);
  }
  $("tickets").replaceChildren(fragment);
  $("empty").hidden=data.tickets.length>0;
  $("spent").textContent=eur(spent);
  $("count").textContent=data.tickets.length+" "+(data.tickets.length===1?"participación":"participaciones");
  $("won").textContent=known?eur(total):"—";
  $("won-note").textContent=known?(winners+" premiada"+(winners===1?"":"s")+" · "+known+"/"+results.length+" consultadas"+(manual?" · manual":"")):"Pendiente de comprobación";
  $("balance-label").textContent=provisional?"Balance provisional":"Balance";
  $("balance").textContent=results.length&&known===results.length?eur(total-spent):"—";
  $("balance").style.color=results.length&&known===results.length&&total-spent>0?"#a8e8b3":"";
}
function setStatus(text, color="") {
  $("draw-status").textContent=text;
  $("status-dot").className="dot"+(color?" "+color:"");
}
function setSync(text) {$("sync-label").textContent=text;}
function time(value){return new Date(value).toLocaleTimeString("es-ES",{timeZone:"Europe/Madrid",hour:"2-digit",minute:"2-digit",second:"2-digit"});}
async function refresh(force=false) {
  clearTimeout(timer);
  if(busy)return;
  if(!data.tickets.length){
    setStatus(new Date().toISOString().slice(0,10)<DRAW?"Esperando al sorteo":"Añade tus números");
    setSync("Añade al menos un número para consultar");
    render();return;
  }
  if(document.hidden&&!force){timer=setTimeout(refresh,60000);return;}
  busy=true;$("refresh").disabled=true;
  const numbers=[...new Set(data.tickets.map(t=>t.number))];
  setSync("Consultando "+numbers.length+" número"+(numbers.length===1?"":"s")+"…");
  try{
    const response=await fetch("/api/check?"+new URLSearchParams({numbers:numbers.join(",")}),{cache:"no-store",signal:AbortSignal.timeout(150000)});
    if(!response.ok)throw new Error("HTTP "+response.status);
    const payload=await response.json();
    if(payload.drawDate!==DRAW||!Array.isArray(payload.results))throw new Error("Respuesta inválida");
    const returned=new Map(payload.results.map(r=>[r.number,r]));
    let errors=0, pending=0, complete=0;
    for(const n of numbers){
      const r=returned.get(n);
      if(validResult(r,n)){
        if(!r.stale)data.last[n]=r;
        automatic.set(n,r);
        if(r.stale)errors++;else if(!r.provisional)complete++;
      }else if(r?.state==="pending"&&!data.last[n]){automatic.set(n,r);pending++;}
      else{
        errors++;
        automatic.set(n,data.last[n]?{...data.last[n],stale:true,provisional:true}:{number:n,state:"unavailable",prizePerTicket:null,source:"El País",provisional:true});
      }
    }
    save();
    if(errors){setStatus("Fuente no disponible"+(errors<numbers.length?" del todo":""),"error");setSync("Última consulta: "+time(payload.serverTime)+" · "+errors+" sin actualizar");}
    else if(pending===numbers.length){setStatus("Esperando al sorteo");setSync("Última consulta: "+time(payload.serverTime)+" · pendiente");}
    else if(complete===numbers.length){setStatus("Sorteo finalizado","ready");setSync("Última consulta: "+time(payload.serverTime)+" · verificar con SELAE");}
    else{setStatus("Resultados provisionales","ready");setSync("Última consulta: "+time(payload.serverTime));}
  } catch {
    for(const n of numbers)automatic.set(n,data.last[n]?{...data.last[n],stale:true,provisional:true}:{number:n,state:"unavailable",prizePerTicket:null,source:"Sin conexión",provisional:true});
    setStatus("No se pudo actualizar","error");
    setSync("Consulta fallida · reintento automático");
  } finally{
    busy=false;$("refresh").disabled=false;render();
    timer=setTimeout(()=>refresh(),60000);
  }
}
function openTicket(id=null){
  editingId=id;
  const existing=data.tickets.find(t=>t.id===id);
  $("ticket-title").textContent=existing?"Editar participación":"Añadir número";
  $("number").value=existing?.number||"";
  $("amount").value=existing?(existing.cents/100).toFixed(2):"20.00";
  $("label").value=existing?.label||"";
  $("delete-ticket").hidden=!existing;
  $("ticket-error").textContent="";
  $("ticket-dialog").showModal();$("number").focus();
}
$("ticket-form").addEventListener("submit",event=>{
  event.preventDefault();
  const number=$("number").value.trim(), cents=amountToCents($("amount").value);
  if(!validNumber(number)||cents===null){$("ticket-error").textContent="Introduce cinco cifras y un importe válido.";return;}
  const existing=data.tickets.find(t=>t.id===editingId);
  if(!existing&&data.tickets.length>=MAX){$("ticket-error").textContent="Límite de 40 participaciones alcanzado.";return;}
  const ticket={id:existing?.id||uid(),number,cents,label:$("label").value.trim().slice(0,60)};
  if(existing)data.tickets=data.tickets.map(t=>t.id===existing.id?ticket:t);else data.tickets.push(ticket);
  save();$("ticket-dialog").close();render();refresh(true);
});
$("delete-ticket").addEventListener("click",()=>{
  data.tickets=data.tickets.filter(t=>t.id!==editingId);
  save();$("ticket-dialog").close();render();refresh(true);
});
function openManual(number){
  manualNumber=number;
  $("manual-number").textContent="Número "+number;
  $("manual-amount").value=Object.hasOwn(data.manual,number)?(data.manual[number]/100).toFixed(2):"";
  $("clear-manual").hidden=!Object.hasOwn(data.manual,number);
  $("manual-error").textContent="";
  $("manual-dialog").showModal();$("manual-amount").focus();
}
$("manual-form").addEventListener("submit",event=>{
  event.preventDefault();
  const cents=amountToCents($("manual-amount").value,true);
  if(cents===null){$("manual-error").textContent="Introduce un premio bruto válido.";return;}
  data.manual[manualNumber]=cents;
  save();$("manual-dialog").close();render();
  toast("Premio manual guardado");
});
$("clear-manual").addEventListener("click",()=>{
  delete data.manual[manualNumber];save();$("manual-dialog").close();render();toast("Anotación eliminada");
});
document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",() => $(b.dataset.close).close()));
$("add").addEventListener("click",()=>openTicket());
$("empty-add").addEventListener("click",()=>openTicket());
$("refresh").addEventListener("click",()=>refresh(true));
function portfolioJSON(){return JSON.stringify({drawDate:DRAW,tickets:data.tickets.map(({number,cents,label})=>({number,cents,label}))});}
function importPortfolio(raw){
  const imported=JSON.parse(raw);
  if(imported.drawDate!==DRAW)throw new Error("La configuración no corresponde a Navidad 2026.");
  const tickets=validateTickets(imported.tickets);
  if(data.tickets.length&&!confirm("¿Sustituir tus participaciones actuales por las importadas?"))return false;
  data=defaults();data.tickets=tickets;automatic.clear();save();render();return true;
}
$("share").addEventListener("click",async()=>{
  if(!data.tickets.length){toast("Añade tus números antes de copiar el enlace.");return;}
  const url = new URL(location.href);
  url.hash="cartera="+encodeURIComponent(portfolioJSON());
  try{await navigator.clipboard.writeText(url.href);toast("Enlace copiado. Ábrelo en el otro dispositivo.");}
  catch{prompt("Copia este enlace para abrirlo en otro dispositivo:",url.href);}
});
$("export").addEventListener("click",()=>{
  const url=URL.createObjectURL(new Blob([portfolioJSON()],{type:"application/json"}));
  const link=document.createElement("a");link.href=url;link.download="mis-decimos-2026.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
$("import-btn").addEventListener("click",()=>$("import-file").click());
$("import-file").addEventListener("change",async event=>{
  const file=event.target.files[0];if(!file)return;
  try{if(file.size>50000)throw new Error("El archivo es demasiado grande.");if(importPortfolio(await file.text())){toast("Participaciones importadas");refresh(true);}}
  catch(error){toast(error.message||"Archivo inválido");}
  event.target.value="";
});
if(location.hash.startsWith("#cartera=")){
  try{if(importPortfolio(decodeURIComponent(location.hash.slice(9))))toast("Participaciones importadas desde el enlace");}
  catch{toast("El enlace de participaciones no es válido.");}
  history.replaceState(null,"",location.pathname+location.search);
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&!busy)refresh();});

const bulbColors=["#ff5555","#5bdd88","#ffd36b","#4aa7ff","#f58de9"];
for(let i=0;i<42;i++){
  const bulb=document.createElement("i");bulb.className="bulb";
  bulb.style.setProperty("--c",bulbColors[i%bulbColors.length]);bulb.style.setProperty("--y",((i%5)*2)+"px");bulb.style.setProperty("--delay",((i%7)*-.43)+"s");$("garland").append(bulb);
}
for(let i=0;i<35;i++){
  const snow=document.createElement("i");snow.className="flake";
  snow.style.setProperty("--x",((i*37.7)%100)+"%");snow.style.setProperty("--size",(2+i%4)+"px");snow.style.setProperty("--opacity",String(.2+(i%6)*.1));snow.style.setProperty("--time",(12+i%14)+"s");snow.style.setProperty("--delay",(-i*.94)+"s");$("snow").append(snow);
}
render();refresh();
