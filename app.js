import {DRAW_DATE as DRAW,DRAW_START,SLOTS,validNumber,normalizeMajors,createLiveClient,checkSnapshot,majorMeta,majorAwards,awardTotal,mergeMajors,makeSimulation} from "./lottery-data.js?v=20261222b";

const $=id=>document.getElementById(id);
const STORE="navidad-2026-v1"; // No cambiar: mantiene las participaciones de la versión anterior.
const MAX=40;
const money=new Intl.NumberFormat("es-ES",{style:"currency",currency:"EUR"});
const eur=cents=>money.format(Math.round(cents)/100);
const defaults=()=>({tickets:[],manual:{},last:{},majorManual:{},lastMajor:null,prefs:{filter:"all",sort:"added"}});
const validCents=v=>Number.isSafeInteger(v)&&v>0&&v<=10_000_000;
const validManual=v=>Number.isSafeInteger(v)&&v>=0&&v<=100_000_000;
const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
const feed=createLiveClient();
let data=defaults(),automatic=new Map(),majorState={state:"pending",status:0,majors:{},source:"Calendario"};
let busy=false,refreshAgain=false,timer,toastTimer,editingId=null,manualNumber=null;
let nextRefresh=0,simulation=null,sourceStatus=0,readyBaseline=false,baseline=new Map(),sound=false,soundContext;
function validateTickets(list){
  if(!Array.isArray(list)||list.length>MAX)throw new Error("La configuración debe contener como máximo 40 participaciones.");
  return list.map(item=>{
    if(!item||!validNumber(item.number)||!validCents(item.cents)||(item.label!=null&&typeof item.label!=="string"))throw new Error("Hay una participación inválida.");
    return {id:uid(),number:item.number,cents:item.cents,label:(item.label||"").slice(0,60)};
  });
}
function validResult(r,number){
  const ms=Date.parse(r?.updatedAt||"");
  return r&&r.number===number&&["prize","no_prize","no_prize_yet"].includes(r.state)&&Number.isFinite(r.prizePerTicket)&&r.prizePerTicket>=0&&Number.isFinite(ms)&&ms>=DRAW_START&&ms<=Date.now()+120000;
}
function validSummary(meta){
  if(!meta||!["ready","pending","unavailable"].includes(meta.state))return null;
  if(meta.state!=="ready")return {...meta,majors:{}};
  const ms=Date.parse(meta.updatedAt||"");
  if(!Number.isInteger(meta.status)||meta.status<1||meta.status>4||!Number.isFinite(ms)||ms<DRAW_START||ms>Date.now()+120000)return null;
  try{return {...meta,majors:normalizeMajors(meta.majors)};}catch{return null;}
}
try{
  const saved=JSON.parse(localStorage.getItem(STORE)||"null");
  if(saved){
    data.tickets=validateTickets(saved.tickets);
    for(const n of Object.keys(saved.manual||{}))if(validNumber(n)&&validManual(saved.manual[n]))data.manual[n]=saved.manual[n];
    for(const n of Object.keys(saved.last||{}))if(validNumber(n)&&validResult(saved.last[n],n)){
      data.last[n]=saved.last[n];automatic.set(n,{...saved.last[n],stale:true,provisional:true});
    }
    try{data.majorManual=normalizeMajors(saved.majorManual||{});}catch{/* Datos manuales anteriores inválidos. */}
    const prev=validSummary(saved.lastMajor);
    if(prev?.state==="ready"){data.lastMajor=prev;majorState={...prev,stale:true};sourceStatus=prev.status||0;}
    if(["all","winners","pending","no-prize"].includes(saved.prefs?.filter))data.prefs.filter=saved.prefs.filter;
    if(["added","prize","number"].includes(saved.prefs?.sort))data.prefs.sort=saved.prefs.sort;
  }
}catch{data=defaults();}
function toast(message){
  $("toast").textContent=message;$("toast").hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$("toast").hidden=true;},4200);
}
function save(){
  try{localStorage.setItem(STORE,JSON.stringify(data));}
  catch{toast("No se ha podido guardar. Exporta tus números para conservarlos.");}
}
function amountToCents(value,allowZero=false){
  if(!/^\d+(?:\.\d{1,2})?$/.test(String(value)))return null;
  const n=Math.round(Number(value)*100);
  return (allowZero?validManual(n):validCents(n))?n:null;
}
function currentMajors(){
  return simulation?{numbers:simulation.majors,origins:{},conflicts:[]}:mergeMajors(majorState.majors,data.majorManual);
}
function effective(number){
  if(simulation)return simulation.results.find(r=>r.number===number)||{number,state:"no_prize_yet",prizePerTicket:0,source:"Simulación",provisional:true,simulation:true};
  if(Object.hasOwn(data.manual,number))return {number,state:data.manual[number]>0?"prize":"no_prize",prizePerTicket:data.manual[number]/100,source:"Anotación manual",manual:true,provisional:true};
  const auto=automatic.get(number)||{number,state:"pending",prizePerTicket:null,source:"Sin consultar"};
  const merged=currentMajors();
  const awards=majorAwards(number,merged.numbers),minimum=awardTotal(awards);
  if(minimum>0&&((auto.prizePerTicket===null)||(auto.prizePerTicket<minimum&&(auto.provisional||auto.stale)))){
    const hasManual=Object.values(merged.origins).includes("manual");
    return {number,state:"prize",prizePerTicket:minimum,source:hasManual?"Principales anotados":"Principales publicados",provisional:true,estimated:true,awards};
  }
  return auto;
}
function prizeCents(ticket,result){
  return typeof result.prizePerTicket==="number"&&Number.isFinite(result.prizePerTicket)?Math.round(result.prizePerTicket*ticket.cents/20):null;
}
function stateLabel(result){
  let label="Pendiente",color="";
  if(result.state==="prize"){label="Premiado";color="good";}
  else if(result.state==="no_prize")label="Sin premio";
  else if(result.state==="no_prize_yet")label="Sin premio aún";
  else if(result.state==="unavailable"){label="Sin conexión";color="bad";}
  if(result.stale){label=result.state==="prize"?"Premio anterior":"Dato anterior";color=result.state==="prize"?"good":"bad";}
  if(result.manual){label=result.prizePerTicket>0?"Premio manual":"Sin premio manual";color="manual-state";}
  if(result.estimated){label="Mínimo previsto";color="manual-state";}
  return {label,color};
}
function prizeType(number,result){
  if(!(result.prizePerTicket>0))return "";
  if(result.manual)return "Premio anotado manualmente";
  const merged=currentMajors();
  const awards=result.awards||majorAwards(number,merged.numbers);
  const known=awardTotal(awards);
  if(known>result.prizePerTicket)return "Importe de la fuente · contrastar";
  const names=[...new Set(awards.map(a=>a.label))];
  const remainder=result.prizePerTicket-known;
  if(!result.simulation&&!result.estimated&&remainder>0){
    if(remainder===100&&Object.keys(merged.numbers).length===13&&!Object.values(merged.origins).includes("manual")&&!result.stale)names.push("posible pedrea");
    else if(names.length)names.push("otros premios");
  }
  return names.length?names.join(" + "):"Premio sin desglose · verificar";
}
function renderMajors(){
  const major=currentMajors(),numbers=major.numbers,participations=new Set(data.tickets.map(t=>t.number));
  const groups=[1,2,3,4,5];
  const fragment=document.createDocumentFragment();
  for(const g of groups){
    const slots=SLOTS.filter(s=>s.group===g);
    const box=document.createElement("div");box.className="major-group"+(g<=3?" top":"");
    const name=document.createElement("span");name.className="major-name";name.textContent=g===4?"Cuartos":g===5?"Quintos":slots[0].label;
    const amount=document.createElement("span");amount.className="major-amount";amount.textContent=eur(slots[0].amount*100).replace(",00","")+" / décimo";
    const values=document.createElement("div");values.className="major-values";
    for(const slot of slots){
      const number=numbers[slot.key],chip=document.createElement("span");chip.className="major-value";
      chip.textContent=number||"-----";
      if(number)chip.classList.add("drawn");
      if(participations.has(number))chip.classList.add("match");
      if(major.origins[slot.key]==="manual")chip.classList.add("manual-major");
      chip.title=slot.label+(number?": "+number:" pendiente")+(major.origins[slot.key]==="manual"?" · anotación manual":"");
      values.append(chip);
    }
    box.append(name,amount,values);fragment.append(box);
  }
  $("major-list").replaceChildren(fragment);
  $("major-count").textContent=Object.keys(numbers).length+"/13";
  let note=simulation?"Simulación ficticia":majorState.state==="ready"?(majorState.source||"Fuente de resultados")+(majorState.stale?" · datos anteriores":""):"Pendiente de publicación";
  if(!simulation&&majorState.state==="pending"&&majorState.source&&majorState.source!=="Calendario")note=majorState.source+" · "+(Date.now()<DRAW_START?"preparada para 2026":"aún sin publicación");
  if(Object.values(major.origins).includes("manual"))note+=" · incluye anotaciones";
  if(major.conflicts.length)note+=" · discrepancias manuales: "+major.conflicts.join(", ")+" (prevalece la fuente automática)";
  if(numbers.numero1)note+=" · Reintegro: "+numbers.numero1.slice(-1);
  $("major-source").textContent=note;
}
function render(){
  const rows=data.tickets.map((ticket,index)=>({ticket,result:effective(ticket.number),index}));
  const spent=rows.reduce((acc,row)=>acc+row.ticket.cents,0);
  let known=0,total=0,winners=0,provisional=false,manual=false,estimate=false;
  for(const {ticket,result} of rows){
    const prize=prizeCents(ticket,result);
    if(prize!==null){known++;total+=prize;if(prize>0)winners++;}
    if(result.provisional||result.stale)provisional=true;
    if(result.manual)manual=true;
    if(result.estimated)estimate=true;
  }
  const filter=$("filter").value,order=$("sort-order").value;
  const displayed=rows.filter(({ticket,result})=>{
    const amount=prizeCents(ticket,result);
    return filter==="all"||(filter==="winners"&&amount>0)||(filter==="pending"&&(amount===null||result.state==="no_prize_yet"))||(filter==="no-prize"&&amount===0&&result.state==="no_prize");
  });
  if(order==="prize")displayed.sort((a,b)=>(prizeCents(b.ticket,b.result)??-1)-(prizeCents(a.ticket,a.result)??-1)||a.index-b.index);
  if(order==="number")displayed.sort((a,b)=>a.ticket.number.localeCompare(b.ticket.number)||a.index-b.index);
  const fragment=document.createDocumentFragment();
  for(const {ticket,result} of displayed){
    const prize=prizeCents(ticket,result);
    const node=$("ticket-template").content.firstElementChild.cloneNode(true),status=stateLabel(result);
    node.classList.toggle("is-prize",prize>0);node.classList.toggle("is-estimate",!!result.estimated);
    node.querySelector(".ticket-ref").textContent=ticket.label||"Participación";
    const chip=node.querySelector(".state");chip.textContent=status.label;if(status.color)chip.classList.add(status.color);
    node.querySelector(".ticket-number").textContent=ticket.number;
    node.querySelector(".ticket-stake").textContent=eur(ticket.cents);
    node.querySelector(".ticket-prize").textContent=prize===null?"—":(result.estimated?"≥ ":"")+eur(prize);
    node.querySelector(".ticket-type").textContent=prizeType(ticket.number,result);
    let source=result.source||"Sin consultar";
    if(result.stale)source+=" · sin actualizar";else if(result.estimated)source+=" · mínimo";else if(result.provisional&&!result.manual&&prize!==null)source+=" · provisional";
    node.querySelector(".ticket-source").textContent=source;
    const edit=node.querySelector(".edit"),manualButton=node.querySelector(".manual");
    edit.setAttribute("aria-label","Editar participación del "+ticket.number);
    manualButton.setAttribute("aria-label","Anotar premio del "+ticket.number);
    edit.disabled=!!simulation;manualButton.disabled=!!simulation;
    edit.addEventListener("click",()=>openTicket(ticket.id));manualButton.addEventListener("click",()=>openManual(ticket.number));
    fragment.append(node);
  }
  $("tickets").replaceChildren(fragment);
  $("empty").hidden=data.tickets.length>0;
  $("filter-empty").hidden=!data.tickets.length||displayed.length>0;
  $("spent").textContent=eur(spent);
  $("count").textContent=rows.length+" "+(rows.length===1?"participación":"participaciones");
  $("won").textContent=known?(estimate?"≥ ":"")+eur(total):"—";
  $("won-note").textContent=known?(winners+" premiada"+(winners===1?"":"s")+" · "+known+"/"+rows.length+" con datos"+(estimate?" · mínimo":manual?" · manual":"")):"Pendiente de comprobación";
  $("balance-label").textContent=provisional?"Balance provisional":"Balance";
  $("balance").textContent=rows.length&&known===rows.length&&!estimate?eur(total-spent):"—";
  $("balance").style.color=rows.length&&known===rows.length&&!estimate&&total-spent>0?"#a8e8b3":"";
  $("recovered").textContent=known&&spent?((estimate||known<rows.length?"≥ ":"")+new Intl.NumberFormat("es-ES",{maximumFractionDigits:1}).format(total/spent*100)+" %"):"—";
  $("recovered-note").textContent=estimate||known<rows.length&&known?"Mínimo con datos disponibles":provisional&&known?"Provisional · bruto":"Sobre el importe jugado";
  renderMajors();
}
function setStatus(text,color=""){$("draw-status").textContent=text;$("status-dot").className="dot"+(color?" "+color:"");}
function setSync(text){$("sync-label").textContent=text;}
function time(value){return new Date(value).toLocaleTimeString("es-ES",{timeZone:"Europe/Madrid",hour:"2-digit",minute:"2-digit",second:"2-digit"});}
function duration(ms){
  const sec=Math.max(0,Math.floor(ms/1000));
  return [Math.floor(sec/3600),Math.floor(sec%3600/60),sec%60].map(n=>String(n).padStart(2,"0")).join(":");
}
function tickClock(){
  const now=Date.now();
  if(simulation){
    $("clock-label").textContent="Reloj de simulación";
    $("draw-clock").textContent=simulation.status===4?"Finalizado":"00:42:18";
    $("poll-clock").textContent="Consultas reales pausadas";
  }else if(now<DRAW_START){
    $("clock-label").textContent="Cuenta atrás · inicio previsto 09:00 h (Madrid)";
    $("draw-clock").textContent=duration(DRAW_START-now);
    $("poll-clock").textContent=busy?"Consultando…":nextRefresh?"Próxima actualización en "+Math.max(0,Math.ceil((nextRefresh-now)/1000))+" s":"";
  }else{
    $("clock-label").textContent=sourceStatus>=3?"Lista de resultados disponible":sourceStatus===2?"Pendiente de verificación oficial":"Desde el inicio previsto · hora de Madrid";
    $("draw-clock").textContent=sourceStatus>=2?"Resultados publicados":duration(now-DRAW_START);
    $("poll-clock").textContent=busy?"Consultando…":nextRefresh?"Próxima actualización en "+Math.max(0,Math.ceil((nextRefresh-now)/1000))+" s":"";
  }
}
function schedule(){
  clearTimeout(timer);
  if(simulation)return;
  const interval=Date.now()>=DRAW_START&&sourceStatus<2?30000:60000;
  nextRefresh=Date.now()+interval;timer=setTimeout(()=>refresh(),interval);tickClock();
}
function acceptSummary(raw){
  const summary=validSummary(raw);
  if(summary?.state==="ready"){
    if(data.lastMajor&&(summary.status<data.lastMajor.status||Date.parse(summary.updatedAt)<Date.parse(data.lastMajor.updatedAt))){
      majorState={...data.lastMajor,stale:true};sourceStatus=data.lastMajor.status;return;
    }
    if(!summary.stale)data.lastMajor=summary;
    majorState=summary;sourceStatus=summary.status;
  }else if(data.lastMajor){
    majorState={...data.lastMajor,stale:true};
  }else{
    majorState=summary||{state:"unavailable",majors:{},source:"Sin conexión"};
    sourceStatus=0;
  }
}
function updateResults(numbers,returned){
  let errors=0,pending=0,complete=0;
  const map=new Map(returned.map(r=>[r.number,r]));
  for(const n of numbers){
    let r=map.get(n);
    const old=data.last[n];
    if(old&&validResult(r,n)&&(Date.parse(r.updatedAt)<Date.parse(old.updatedAt)||Number(r.prizePerTicket)<Number(old.prizePerTicket)||(!old.provisional&&r.provisional)))r={...old,stale:true,provisional:true};
    if(validResult(r,n)){
      if(!r.stale)data.last[n]=r;
      automatic.set(n,r);
      if(r.stale)errors++;else if(!r.provisional)complete++;
    }else if(r?.state==="pending"&&!data.last[n]){automatic.set(n,r);pending++;}
    else{
      errors++;automatic.set(n,data.last[n]?{...data.last[n],stale:true,provisional:true}:{number:n,state:"unavailable",prizePerTicket:null,source:"Sin conexión",provisional:true});
    }
  }
  return {errors,pending,complete};
}
function updateCelebration(numbers){
  let newPrize=false;
  for(const n of numbers){
    const result=effective(n);
    if(!result.stale&&!result.manual&&!result.estimated&&typeof result.prizePerTicket==="number"){
      const old=baseline.get(n)||0;
      if(readyBaseline&&result.prizePerTicket>old)newPrize=true;
      baseline.set(n,Math.max(old,result.prizePerTicket));
    }
  }
  if(readyBaseline&&newPrize)celebrate();
  if(["ready","pending"].includes(majorState.state))readyBaseline=true;
}
async function refresh(force=false){
  if(simulation)return;
  if(busy){if(force)refreshAgain=true;return;}
  clearTimeout(timer);
  if(document.hidden&&!force){schedule();return;}
  busy=true;$("refresh").disabled=true;
  const numbers=[...new Set(data.tickets.map(t=>t.number))];
  setSync("Consultando fuente de resultados…");tickClock();
  try{
    let response,via="JSON público";
    try{
      const snapshot=await feed.snapshot({force});
      via=snapshot.source;
      response={drawDate:DRAW,serverTime:new Date().toISOString(),results:checkSnapshot(snapshot,numbers),summary:majorMeta(snapshot)};
    }catch(error){
      if(location.hostname.endsWith(".github.io"))throw error;
      via="Servidor";
      const r=await fetch("./api/check?"+new URLSearchParams({numbers:numbers.join(","),summary:"1"}),{cache:"no-store",signal:AbortSignal.timeout(150000)});
      if(!r.ok)throw new Error("HTTP "+r.status);
      response=await r.json();
    }
    if(simulation)return;
    if(response.drawDate!==DRAW||!Array.isArray(response.results))throw new Error("Respuesta inválida");
    acceptSummary(response.summary);
    const stats=updateResults(numbers,response.results);
    const label="Consulta: "+time(response.serverTime)+" · "+via+(majorState.updatedAt?" · Último cambio: "+time(majorState.updatedAt)+(majorState.entries?" · "+majorState.entries+" números con premio":""):"");
    if(majorState.stale||stats.errors){
      setStatus("Datos parciales o sin actualizar","error");
      setSync(label+(stats.errors?" · "+stats.errors+" sin actualizar":""));
    }else if(majorState.delayed){
      setStatus("Datos provisionales · posible retraso de más de 5 min","error");setSync(label);
    }else if(majorState.state==="pending"){
      setStatus(Date.now()<DRAW_START?"Esperando al sorteo":"Esperando publicación de resultados");
      setSync(label+" · "+(majorState.source==="Calendario"?"sin acceso a la fuente":"fuente preparada"));
    }else if(sourceStatus===4){
      setStatus("Resultados finales según la fuente","ready");setSync(label+" · verificar con SELAE");
    }else if(sourceStatus>=3){
      setStatus("Lista oficial disponible","ready");setSync(label+" · pendiente de contrastar");
    }else if(sourceStatus===2){
      setStatus("Principales publicados · provisional","ready");setSync(label);
    }else if(majorState.state==="ready"||stats.complete>0){
      setStatus("Resultados provisionales","ready");setSync(label);
    }else{
      setStatus("Sin datos de la fuente","error");setSync(label);
    }
    updateCelebration(numbers);save();
  }catch{
    if(!simulation){
      acceptSummary(null);updateResults(numbers,[]);
      setStatus(Date.now()<DRAW_START?"Esperando al sorteo · fuente sin conexión":"Fuente no disponible","error");setSync("No se pudo consultar · reintento automático");
    }
  }finally{
    busy=false;$("refresh").disabled=!!simulation;
    if(simulation)showSimulation();else{render();if(refreshAgain){refreshAgain=false;refresh(true);}else schedule();}
  }
}

function openTicket(id=null){
  if(simulation)return;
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
  if(simulation)return;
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
  const prefs=data.prefs;data=defaults();data.prefs=prefs;data.tickets=tickets;automatic.clear();majorState={state:"pending",status:0,majors:{},source:"Calendario"};sourceStatus=0;baseline.clear();readyBaseline=false;save();render();return true;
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


function openMajors(){
  if(simulation)return;
  const container=$("major-inputs");container.replaceChildren();
  for(const slot of SLOTS){
    const label=document.createElement("label"),input=document.createElement("input");
    const auto=majorState.majors?.[slot.key];
    input.name=slot.key;input.inputMode="numeric";input.pattern="[0-9]{5}";input.maxLength=5;input.placeholder="-----";input.autocomplete="off";
    input.value=auto||data.majorManual[slot.key]||"";input.disabled=!!auto;
    label.textContent=slot.label+(slot.group>=4?" "+(Number(slot.key.slice(6))-(slot.group===4?3:5)):"")+(auto?" · auto":"");
    label.append(input);container.append(label);
  }
  $("major-error").textContent="";$("major-dialog").showModal();
}
$("major-edit").addEventListener("click",openMajors);
$("major-form").addEventListener("submit",event=>{
  event.preventDefault();
  const entries={};
  try{
    for(const input of $("major-inputs").querySelectorAll("input")){
      if(input.disabled||!input.value.trim())continue;
      if(!validNumber(input.value.trim()))throw new Error("Introduce números de cinco cifras.");
      entries[input.name]=input.value.trim();
    }
    normalizeMajors({...majorState.majors,...entries});
    data.majorManual=entries;save();$("major-dialog").close();render();toast("Premios principales anotados · provisionales");
  }catch(error){$("major-error").textContent=error.message;}
});
const simulationControls=["refresh","add","empty-add","major-edit","share","export","import-btn"];
function showSimulation(){
  $("simulation-banner").hidden=false;
  $("simulate").disabled=true;
  $("sim-step").disabled=simulation.stage>=2;
  for(const id of simulationControls)$(id).disabled=true;
  setStatus(simulation.stage>=2?"Simulación finalizada":"Simulación en curso","ready");
  setSync("Datos ficticios · no se guardan ni sustituyen resultados reales");
  render();tickClock();
}
function simulateStage(stage){
  simulation={...makeSimulation(data.tickets.map(t=>t.number),stage),stage};
  clearTimeout(timer);nextRefresh=0;showSimulation();celebrate();
}
$("simulate").addEventListener("click",()=>{
  if(!data.tickets.length){toast("Añade al menos una participación para ver la simulación.");return;}
  simulateStage(1);
});
$("sim-step").addEventListener("click",()=>{if(simulation)simulateStage(2);});
$("sim-exit").addEventListener("click",()=>{
  simulation=null;$("simulation-banner").hidden=true;$("simulate").disabled=false;
  for(const id of simulationControls)$(id).disabled=false;
  $("refresh").disabled=busy;
  $("filter").value=data.prefs.filter;$("sort-order").value=data.prefs.sort;
  setStatus("Regresando a los resultados reales");setSync("Consultando fuente de resultados…");render();tickClock();refresh(true);
});
const colors=["#e8bc5c","#fbf1c8","#d23a54","#289b73","#69bfff"];
function celebrate(){
  const fragment=document.createDocumentFragment();
  for(let i=0;i<48;i++){
    const piece=document.createElement("i");piece.className="confetti-piece";
    piece.style.setProperty("--x",Math.random()*100+"%");piece.style.setProperty("--dx",(Math.random()*160-80)+"px");piece.style.setProperty("--delay",Math.random()*.5+"s");piece.style.setProperty("--color",colors[i%colors.length]);fragment.append(piece);
  }
  const container=$("confetti");container.replaceChildren(fragment);
  setTimeout(()=>container.replaceChildren(),2600);
  if(sound&&soundContext?.state==="running"){
    const t=soundContext.currentTime;
    [523.25,659.25,783.99,1046.5].forEach((frequency,i)=>{
      const osc=soundContext.createOscillator(),gain=soundContext.createGain(),start=t+i*.105;
      osc.type="sine";osc.frequency.value=frequency;
      gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(.065,start+.035);gain.gain.exponentialRampToValueAtTime(.0001,start+.48);
      osc.connect(gain);gain.connect(soundContext.destination);osc.start(start);osc.stop(start+.5);
    });
  }
}
$("sound-toggle").addEventListener("click",async()=>{
  if(!sound){
    try{
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio)throw new Error("Audio no disponible");
      soundContext ||= new Audio();await soundContext.resume();sound=true;
    }catch{toast("Sonido no disponible en este navegador.");return;}
  }else sound=false;
  $("sound-toggle").textContent="Sonido: "+(sound?"sí":"no");$("sound-toggle").setAttribute("aria-pressed",String(sound));
});
$("fullscreen").addEventListener("click",async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();
    else toast("La pantalla completa no está disponible en este navegador.");
  }catch{toast("No se pudo activar la pantalla completa.");}
});
document.addEventListener("fullscreenchange",()=>{$("fullscreen").textContent=document.fullscreenElement?"Salir de pantalla completa":"Pantalla completa";});
for(const [id,key] of [["filter","filter"],["sort-order","sort"]]){
  $(id).value=data.prefs[key];
  $(id).addEventListener("change",()=>{if(!simulation){data.prefs[key]=$(id).value;save();}render();});
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&!busy&&!simulation)refresh();});

const bulbColors=["#ff5555","#5bdd88","#ffd36b","#4aa7ff","#f58de9"];
for(let i=0;i<42;i++){
  const bulb=document.createElement("i");bulb.className="bulb";
  bulb.style.setProperty("--c",bulbColors[i%bulbColors.length]);bulb.style.setProperty("--y",((i%5)*2)+"px");bulb.style.setProperty("--delay",((i%7)*-.43)+"s");$("garland").append(bulb);
}
for(let i=0;i<35;i++){
  const snow=document.createElement("i");snow.className="flake";
  snow.style.setProperty("--x",((i*37.7)%100)+"%");snow.style.setProperty("--size",(2+i%4)+"px");snow.style.setProperty("--opacity",String(.2+(i%6)*.1));snow.style.setProperty("--time",(12+i%14)+"s");snow.style.setProperty("--delay",(-i*.94)+"s");$("snow").append(snow);
}

render();tickClock();setInterval(tickClock,1000);refresh();
