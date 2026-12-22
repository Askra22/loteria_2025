// Fuentes publicadas para uso de terceros: pclemente/NumerosLoteriaNavidad.
// https://github.com/pclemente/NumerosLoteriaNavidad
export const DRAW_YEAR = 2026;
export const DRAW_DATE = "2026-12-22";
export const DRAW_START = Date.parse("2026-12-22T09:00:00+01:00");
export const DRAW_ISO = "2026-12-22T09:00:00+01:00";
export const SOURCE = "RTVE · JSON de Pablo Clemente";
export const BASES = [
  "https://raw.githubusercontent.com/pclemente/NumerosLoteriaNavidad/main/output/",
  "https://api-loteria.pabloclementeperez.com/output/"
];
export const SLOTS = Object.freeze([
  {key:"numero1",label:"Gordo",amount:400000,group:1},
  {key:"numero2",label:"Segundo",amount:125000,group:2},
  {key:"numero3",label:"Tercero",amount:50000,group:3},
  ...Array.from({length:2},(_,i)=>({key:"numero"+(i+4),label:"Cuarto",amount:20000,group:4})),
  ...Array.from({length:8},(_,i)=>({key:"numero"+(i+6),label:"Quinto",amount:6000,group:5}))
]);
export const validNumber = n => typeof n==="string" && /^\d{5}$/.test(n);
const integer = value => {
  if(typeof value==="number"&&Number.isSafeInteger(value))return value;
  if(typeof value==="string"&&/^-?\d+$/.test(value)&&Number.isSafeInteger(Number(value)))return Number(value);
  throw new Error("Dato numérico no válido");
};
export const asNumber = value => {
  const n=integer(value);
  if(n<0||n>99999)throw new Error("Número fuera de rango");
  return String(n).padStart(5,"0");
};
export function parseCurrentStatus(current){
  if(!current||integer(current.year)!==DRAW_YEAR||integer(current.error)!==0||current.drawDate!==DRAW_ISO||current.timezone!=="Europe/Madrid")throw new Error("El estado no pertenece a Navidad 2026");
  const status=integer(current.status);
  if(status<0||status>4)throw new Error("Estado del sorteo desconocido");
  return status;
}
export function normalizeMajors(summary,{allowMissing=true}={}){
  const majors={};
  const seen=new Set();
  for(const slot of SLOTS){
    const value=summary?.[slot.key];
    if(value===undefined||value===null||value===""||value===-1||value==="-1"||value==="-----"){
      if(!allowMissing)throw new Error("Faltan premios principales");
      continue;
    }
    const number=asNumber(value);
    if(seen.has(number))throw new Error("Número principal duplicado");
    seen.add(number);majors[slot.key]=number;
  }
  return majors;
}
export function validateSnapshot(current,summary,numbers,legacyStatus,now=Date.now()){
  const status=parseCurrentStatus(current);
  if(status===0)return {state:"pending",status:0,majors:{},prizes:{},source:SOURCE,updatedAt:null};
  for(const obj of [summary,numbers,legacyStatus]){
    if(!obj||integer(obj.year)!==DRAW_YEAR||integer(obj.status)!==status)throw new Error("Ficheros de diferentes temporadas o estados");
  }
  if(integer(summary.error)!==0||integer(legacyStatus.error)!==0)throw new Error("La fuente informa de un error");
  const ms=integer(summary.timestamp)*1000;
  if(ms<DRAW_START||ms>now+120000||ms>=Date.parse("2027-01-01T00:00:00+01:00"))throw new Error("Timestamp de otra temporada");
  const majors=normalizeMajors(summary,{allowMissing:status<3});
  // Las pedreas pueden publicarse antes del primer premio principal.
  if(status!==1&&!Object.keys(majors).length)throw new Error("Resumen incompleto");
  const prizes={};
  let sum=0;
  for(const [key,value] of Object.entries(numbers)){
    if(key==="status"||key==="year")continue;
    if(!/^(?:0|[1-9]\d{0,4})$/.test(key))throw new Error("Clave de premio desconocida");
    const amount=integer(value);
    if(amount<=0||amount>14000000)throw new Error("Importe por serie no válido");
    prizes[asNumber(key)]=amount/10;sum+=amount;
  }
  if(!Object.keys(prizes).length||sum>14000000)throw new Error("Listado de premios vacío o inválido");
  for(const slot of SLOTS)if(majors[slot.key]&&!(prizes[majors[slot.key]]>=slot.amount))throw new Error("El resumen no coincide con los premios publicados");
  if(status===4&&sum!==14000000)throw new Error("Fondo final no coincide con el programa de premios");
  return {state:"ready",status,majors,prizes,source:SOURCE,updatedAt:new Date(ms).toISOString()};
}
export function createCommunityClient({fetchImpl=fetch,bases=BASES,clock=Date.now}={}){
  let cached=null, inFlight=null, lastAttempt=0, lastError=null;
  async function json(base,file){
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),10000);
    try{
      const response=await fetchImpl(base+file,{cache:"no-cache",signal:controller.signal});
      if(!response.ok)throw new Error("HTTP "+response.status);
      const value=await response.json();
      if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("JSON no válido");
      return value;
    }finally{clearTimeout(timeout);}
  }
  async function load(){
    for(const base of bases){
      try{
        const current=await json(base,"LoteriaNavidadCurrentStatus.json");
        const status=parseCurrentStatus(current);
        if(status===0){
          if(cached?.snapshot?.state==="ready")throw new Error("Estado anterior al ya publicado");
          return {state:"pending",status:0,majors:{},prizes:{},source:SOURCE,updatedAt:null};
        }
        const summary=await json(base,"LoteriaNavidadResumen.json");
        // El mapa grande no se descarga de nuevo si el timestamp y el estado no cambian.
        if(cached?.snapshot&&cached.snapshot.status===status&&integer(summary.year)===DRAW_YEAR&&integer(summary.status)===status&&integer(summary.error)===0&&integer(summary.timestamp)*1000===Date.parse(cached.snapshot.updatedAt))return cached.snapshot;
        const [numbers,legacy]=await Promise.all([json(base,"LoteriaNavidad.json"),json(base,"LoteriaNavidadStatus.json")]);
        const snapshot=validateSnapshot(current,summary,numbers,legacy,clock());
        const old=cached?.snapshot;
        if(old&&(snapshot.status<old.status||Date.parse(snapshot.updatedAt)<Date.parse(old.updatedAt)))throw new Error("Versión anterior ya superada");
        return snapshot;
      }catch(error){lastError=error;}
    }
    throw lastError||new Error("Fuente no disponible");
  }
  return {
    async snapshot({force=false}={}){
      if(inFlight)return inFlight;
      if(!force&&lastAttempt&&clock()-lastAttempt<45000&&cached?.snapshot)return lastError?{...cached.snapshot,stale:true}:cached.snapshot;
      lastAttempt=clock();lastError=null;
      inFlight=load().then(snapshot=>{
        cached={snapshot};lastError=null;return snapshot;
      }).catch(error=>{
        lastError=error;
        if(cached?.snapshot?.state==="ready")return {...cached.snapshot,stale:true};
        throw error;
      }).finally(()=>{inFlight=null;});
      return inFlight;
    }
  };
}
export function checkSnapshot(snapshot,numbers){
  return numbers.map(number=>{
    if(snapshot.state==="pending")return {number,state:"pending",prizePerTicket:null,source:snapshot.source,provisional:true,updatedAt:null};
    const amount=snapshot.prizes[number]||0;
    const final=snapshot.status===4&&!snapshot.stale;
    return {number,state:amount>0?"prize":final?"no_prize":"no_prize_yet",prizePerTicket:amount,source:snapshot.source,estimated:!!snapshot.pending?.includes(number),provisional:!final,status:snapshot.status,updatedAt:snapshot.updatedAt,stale:!!snapshot.stale};
  });
}
export function majorMeta(snapshot){
  return {state:snapshot.state,status:snapshot.status,majors:snapshot.majors,source:snapshot.source,updatedAt:snapshot.updatedAt,stale:!!snapshot.stale,delayed:!!snapshot.delayed,entries:Object.keys(snapshot.prizes||{}).length};
}
// Programa SELAE Navidad 2026: premios por décimo, no por serie.
export function majorAwards(number,majors){
  if(!validNumber(number))throw new Error("Número no válido");
  const awards=[],n=Number(number);
  const approx=[2000,1250,960];
  for(const slot of SLOTS){
    const winning=majors?.[slot.key];
    if(!validNumber(winning))continue;
    if(number===winning){awards.push({label:slot.label,amount:slot.amount});continue;}
    const w=Number(winning);
    if(slot.group<=3&&(Math.abs(w-n)===1||Math.abs(w-n)===99999))awards.push({label:"Aproximación · "+slot.label,amount:approx[slot.group-1]});
    if(slot.group<=4&&Math.floor(n/100)===Math.floor(w/100))awards.push({label:"Centena · "+slot.label,amount:100});
    if(slot.group<=3&&n%100===w%100)awards.push({label:"Terminación · "+slot.label,amount:100});
    if(slot.group===1&&n%10===w%10)awards.push({label:"Reintegro",amount:20});
  }
  return awards;
}
export const awardTotal=awards=>awards.reduce((sum,a)=>sum+a.amount,0);
export function mergeMajors(automatic={},manual={}){
  const numbers={},origins={},conflicts=[];
  const reserved=new Set(Object.values(automatic).filter(validNumber));
  for(const slot of SLOTS){
    const auto=automatic[slot.key], entry=manual[slot.key];
    if(validNumber(auto)){
      numbers[slot.key]=auto;origins[slot.key]="automatic";
      if(validNumber(entry)&&entry!==auto)conflicts.push(slot.label);
    }else if(validNumber(entry)){
      if(reserved.has(entry)||Object.values(numbers).includes(entry)){conflicts.push(slot.label);continue;}
      numbers[slot.key]=entry;origins[slot.key]="manual";
    }
  }
  return {numbers,origins,conflicts};
}
export function makeSimulation(numbers,stage=1){
  const chosen=[...new Set(numbers.filter(validNumber))],all={};
  const used=new Set();
  const take=(preferred,seed)=>{
    let n=validNumber(preferred)&&!used.has(preferred)?preferred:String(seed).padStart(5,"0");
    while(used.has(n)||(!preferred&&chosen.includes(n)))n=String((Number(n)+173)%100000).padStart(5,"0");
    used.add(n);return n;
  };
  all.numero1=take(chosen[0],54321);
  all.numero6=take(chosen[1],87654);
  for(let i=2;i<=13;i++)if(i!==6)all["numero"+i]=take(null,(12713+i*6173)%100000);
  const final=stage>=2;
  const majors=final?all:{numero1:all.numero1,numero6:all.numero6,numero2:all.numero2};
  const results=chosen.map((number,i)=>{
    const awards=majorAwards(number,majors);
    if(i===2)awards.push({label:"Pedrea",amount:100});
    const price=awardTotal(awards);
    return {number,state:price>0?"prize":final?"no_prize":"no_prize_yet",prizePerTicket:price,source:"Simulación",provisional:!final,simulation:true,awards};
  });
  return {majors,results,status:final?4:1};
}

export function parseDirect(payload,now=Date.now()){
  if(payload?.year!==DRAW_YEAR||payload.status!==1||!payload.prizes||!payload.majors||
      !Number.isSafeInteger(payload.maxAge)||payload.maxAge<0)throw new Error("Formato de RTVE inválido");
  const state={year:DRAW_YEAR,status:1,error:0};
  const snapshot=validateSnapshot({...state,drawDate:DRAW_ISO,timezone:"Europe/Madrid"},
    {...payload.majors,...state,timestamp:payload.timestamp},
    {...payload.prizes,year:DRAW_YEAR,status:1},state,now);
  return {...snapshot,source:"RTVE · 20 tramos",maxAge:payload.maxAge,pending:(payload.pending||[]).map(asNumber)};
}
export function selectLive(candidates, previous, now){
  const valid=candidates.filter(s=>s?.state==="ready"&&!s.stale);
  if(previous?.state==="ready")valid.push({...previous,stale:true});
  if(!valid.length)return candidates.find(s=>s?.state==="ready")||candidates.find(s=>s?.state==="pending");
  // Un fichero más reciente con menos números puede ser una caché parcial.
  const score=s=>Object.values(s.prizes).reduce((a,b)=>a+b,0);
  valid.sort((a,b)=>b.status-a.status||score(b)-score(a)||Date.parse(b.updatedAt)-Date.parse(a.updatedAt)||Number(!!a.stale)-Number(!!b.stale));
  const chosen=valid[0];
  const delay=Math.max(0,now-Date.parse(chosen.updatedAt))+(chosen.maxAge||0)*1000;
  return {...chosen,delayed:chosen.status===1&&delay>300000};
}
export function createLiveClient({fetchImpl=fetch,clock=Date.now,backup=createCommunityClient({fetchImpl,clock})}={}){
  let previous,lastBackup=0,reserve=null;
  const url="https://raw.githubusercontent.com/Askra22/loteria_2025/resultados-2026/directo.json";
  async function direct(){
    const res=await fetchImpl(url+"?v="+Math.floor(clock()/30000),{cache:"no-store",signal:AbortSignal.timeout(6000)});
    if(!res.ok)throw new Error("RTVE HTTP "+res.status);
    return parseDirect(await res.json(),clock());
  }
  return {async snapshot({force=false}={}){
    const now=clock();
    if(now<DRAW_START||now>DRAW_START+7*3600000)return backup.snapshot({force});
    const fresh=await direct().catch(()=>null);
    const candidates=[fresh];
    if(!fresh||force||!lastBackup||now-lastBackup>=120000||now-Date.parse(fresh.updatedAt)>180000){
      lastBackup=now;
      reserve=await backup.snapshot({force}).catch(()=>null);
    }
    if(reserve)candidates.push(reserve);
    const result=selectLive(candidates,previous,clock());
    if(!result)throw new Error("No hay datos válidos");
    if(!result.stale)previous=result;
    return result;
  }};
}
