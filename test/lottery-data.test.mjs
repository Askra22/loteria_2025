import test from "node:test";
import assert from "node:assert/strict";
import {DRAW_ISO,DRAW_START,SOURCE,SLOTS,parseCurrentStatus,normalizeMajors,validateSnapshot,createCommunityClient,checkSnapshot,majorAwards,awardTotal,mergeMajors,makeSimulation} from "../lottery-data.js";

const now=DRAW_START+3600000;
const current=status=>({year:2026,error:0,status,drawDate:DRAW_ISO,timezone:"Europe/Madrid"});
const summary=(status=1,extra={})=>({year:2026,error:0,status,timestamp:now/1000,numero1:12345,...extra});
const numbers=(status=1,extra={})=>({year:"2026",status:String(status),"12345":"4000000","99945":"1200",...extra});
const legacy=status=>({year:2026,status,error:0});
const snapshot=(status=1)=>validateSnapshot(current(status),summary(status),numbers(status),legacy(status),now);

test("estado actual preparado 2026 sin leer histórico de 2025",()=>{
  assert.equal(parseCurrentStatus(current(0)),0);
  assert.equal(validateSnapshot(current(0)).state,"pending");
  assert.equal(checkSnapshot(validateSnapshot(current(0)),["00123"])[0].prizePerTicket,null);
});
test("rechaza año ajeno, fecha errónea y estado inesperado",()=>{
  for(const payload of [{...current(0),year:2025},{...current(0),drawDate:"2025-12-22T09:00:00+01:00"},{...current(0),status:9}])assert.throws(()=>parseCurrentStatus(payload));
});
test("convierte premios por serie y distingue cero provisional",()=>{
  const results=checkSnapshot(snapshot(),["12345","99945","00123"]);
  assert.equal(results[0].prizePerTicket,400000);
  assert.equal(results[1].prizePerTicket,120);
  assert.equal(results[2].prizePerTicket,0);
  assert.equal(results[2].state,"no_prize_yet");
  assert.equal(results[2].provisional,true);
});
test("rechaza mezclas de estado o año y timestamp antiguo",()=>{
  assert.throws(()=>validateSnapshot(current(1),summary(1,{year:2025}),numbers(),legacy(1),now));
  assert.throws(()=>validateSnapshot(current(1),summary(),numbers(2),legacy(1),now));
  assert.throws(()=>validateSnapshot(current(1),summary(1,{timestamp:(DRAW_START-60000)/1000}),numbers(),legacy(1),now));
});
test("cero inicial y número 00000 no confunden los marcadores pendientes",()=>{
  const data=validateSnapshot(current(1),summary(1,{numero1:0,numero2:-1}),{year:"2026",status:"1","0":"4000000"},legacy(1),now);
  assert.equal(data.majors.numero1,"00000");
  assert.equal(data.majors.numero2,undefined);
  assert.equal(checkSnapshot(data,["00000"])[0].prizePerTicket,400000);
});
test("rechaza principales duplicados o mapa sin premio principal",()=>{
  assert.throws(()=>normalizeMajors({numero1:12345,numero2:12345}));
  assert.throws(()=>validateSnapshot(current(1),summary(),{year:"2026",status:"1","12":"100"},legacy(1),now));
});
test("Gordo, aproximación, centena, terminación y reintegro",()=>{
  const majors={numero1:"12345"};
  assert.equal(awardTotal(majorAwards("12345",majors)),400000);
  assert.equal(awardTotal(majorAwards("12344",majors)),2100);
  assert.equal(awardTotal(majorAwards("12380",majors)),100);
  assert.equal(awardTotal(majorAwards("99945",majors)),120);
  assert.equal(awardTotal(majorAwards("98765",majors)),20);
  assert.equal(awardTotal(majorAwards("98764",majors)),0);
});
test("aproximaciones circulares y acumulación de premios",()=>{
  assert.equal(awardTotal(majorAwards("99999",{numero1:"00000"})),2000);
  assert.equal(awardTotal(majorAwards("20001",{numero2:"20000",numero4:"20050"})),1450);
  assert.equal(awardTotal(majorAwards("30001",{numero3:"30000"})),1060);
  assert.equal(awardTotal(majorAwards("30001",{numero6:"30000"})),0);
});
test("los principales automáticos prevalecen sin duplicar números manuales",()=>{
  const m=mergeMajors({numero1:"12345"},{numero1:"54321",numero2:"12345",numero3:"00001"});
  assert.deepEqual(m.numbers,{numero1:"12345",numero3:"00001"});
  assert.equal(m.conflicts.length,2);
  assert.equal(m.origins.numero3,"manual");
});
test("simulación aislada y con premios ficticios, no modifica entradas",()=>{
  const input=["00123","54321","00333","00123"];
  const first=makeSimulation(input,1),final=makeSimulation(input,2);
  assert.equal(first.status,1);
  assert.equal(final.status,4);
  assert.equal(first.majors.numero1,"00123");
  assert.equal(Object.keys(final.majors).length,13);
  assert.equal(new Set(Object.values(final.majors)).size,13);
  assert.equal(first.results.length,3);
  assert.equal(first.results[0].simulation,true);
  assert.deepEqual(input,["00123","54321","00333","00123"]);
});
test("solo consulta el estado de temporada antes de comenzar",async()=>{
  const paths=[];
  const client=createCommunityClient({bases:["https://test/"],clock:()=>now,fetchImpl:async url=>{
    paths.push(url);return Response.json(current(0));
  }});
  assert.equal((await client.snapshot()).state,"pending");
  assert.deepEqual(paths,["https://test/LoteriaNavidadCurrentStatus.json"]);
});
test("reutiliza el mapa grande y conserva los datos si falla la publicación",async()=>{
  let t=now,down=false;
  const paths=[];
  const client=createCommunityClient({bases:["https://test/"],clock:()=>t,fetchImpl:async url=>{
    paths.push(url);
    if(down)throw new Error("offline");
    const file=url.split("/").pop();
    return Response.json(file==="LoteriaNavidadCurrentStatus.json"?current(1):file==="LoteriaNavidadResumen.json"?summary():file==="LoteriaNavidadStatus.json"?legacy(1):numbers());
  }});
  assert.equal((await client.snapshot()).prizes["12345"],400000);
  assert.equal(paths.length,4);
  t+=60000;
  assert.equal((await client.snapshot()).prizes["12345"],400000);
  assert.equal(paths.length,6);
  down=true;t+=60000;
  const old=await client.snapshot();
  assert.equal(old.stale,true);
  assert.equal(checkSnapshot(old,["12345"])[0].provisional,true);
});
test("resultado final se exige completo, contrastado y con fondo oficial",()=>{
  const majors=Object.fromEntries(SLOTS.map((s,i)=>[s.key,10000+i]));
  const map=Object.fromEntries(SLOTS.map((s,i)=>[String(10000+i),String(s.amount*10)]));
  const subtotal=SLOTS.reduce((sum,s)=>sum+s.amount*10,0);
  assert.throws(()=>validateSnapshot(current(4),summary(4,majors),{year:"2026",status:"4",...map},legacy(4),now));
  const full=validateSnapshot(current(4),summary(4,majors),{year:"2026",status:"4",...map,"77777":String(14000000-subtotal)},legacy(4),now);
  assert.equal(checkSnapshot(full,["00001"])[0].state,"no_prize");
  assert.equal(checkSnapshot(full,["00001"])[0].provisional,false);
});

test("admite pedreas antes de los principales y conserva el cero provisional",()=>{
  const early=summary(1,Object.fromEntries(SLOTS.map(s=>[s.key,-1])));
  const map={year:"2026",status:"1","3334":"1000"};
  const live=validateSnapshot(current(1),early,map,legacy(1),now);
  assert.deepEqual(live.majors,{});
  const [winner,other]=checkSnapshot(live,["03334","00123"]);
  assert.equal(winner.prizePerTicket,100);
  assert.equal(other.state,"no_prize_yet");
  assert.equal(other.provisional,true);
  assert.throws(()=>validateSnapshot(current(1),early,{year:"2026",status:"1"},legacy(1),now));
  assert.throws(()=>validateSnapshot(current(1),early,{...map,year:"2025"},legacy(1),now));
});

import {parseDirect,selectLive,createLiveClient} from "../lottery-data.js";
const directo={year:2026,status:1,timestamp:now/1000,maxAge:8,majors:{numero6:46081,numero7:80438},pending:[80438],prizes:{"46081":60000,"80438":60000,"3334":1000}};
test("RTVE: dos quintos y pedrea, uno pendiente del tramo",()=>{
  const s=parseDirect(directo,now),r=checkSnapshot(s,["46081","80438","03334"]);
  assert.deepEqual(r.map(x=>x.prizePerTicket),[6000,6000,100]);
  assert.equal(r[1].estimated,true);
  assert.equal(r[0].estimated,false);
  assert.throws(()=>parseDirect({...directo,year:2025},now));
  assert.throws(()=>parseDirect({...directo,prizes:{"46081":1000}},now));
});
test("no pierde premios si un servidor ofrece una lista incompleta posterior",()=>{
  const full=parseDirect(directo,now);
  const partial=parseDirect({...directo,timestamp:now/1000+60,prizes:{"46081":60000,"80438":60000}},now+60000);
  assert.equal(selectLive([partial],full,now+60000).stale,true);
  assert.equal(selectLive([full],null,now+300000).delayed,true);
});
test("cambia al respaldo si no puede cargar el directo",async()=>{
  const c=createLiveClient({clock:()=>now,fetchImpl:async()=>{throw Error("offline")},backup:{snapshot:async()=>snapshot()}});
  assert.equal((await c.snapshot()).prizes["12345"],400000);
});
test("la consulta del listado no envía participaciones",async()=>{
  const c=createLiveClient({clock:()=>now,fetchImpl:async url=>{assert.match(url,/directo.json\?v=\d+$/);return Response.json(directo)},backup:{snapshot:async()=>{throw Error("offline")}}});
  assert.equal((await c.snapshot()).prizes["03334"],100);
});
