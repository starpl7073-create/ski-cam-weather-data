// Korea: ECMWF vs MSM vs blend (Open-Meteo previous runs, lead 24 h) against KMA snow-depth rises; wet cooling check.
//   node scripts/backtest/kr-compare.mjs
import { readFile, readdir } from 'node:fs/promises';
const { walk, SEASONS } = await import('./history.mjs');
const D=new URL('../../backtest/kr/', import.meta.url).pathname;
const rj=async p=>JSON.parse(await readFile(p,'utf8'));
const { stations } = await rj(D+'stations.json');
const obsBy={}; for (const f of await readdir(D+'obs')) { const o=await rj(D+'obs/'+f); obsBy[o.sid]=o; }
const fcs=async m=>{const o={};for(const f of await readdir(D+'fc/'+m)){const x=await rj(D+'fc/'+m+'/'+f);o[x.sid]=x}return o};
const st=(rows,k)=>{const sn=rows.filter(r=>Math.max(r.obs,r.e,r.m)>=3),big=sn.filter(r=>r.obs>=10);
 return {n:sn.length,obs:Math.round(sn.reduce((a,r)=>a+r.obs,0)),fc:Math.round(sn.reduce((a,r)=>a+r[k],0)),mae:+(sn.reduce((a,r)=>a+Math.abs(r[k]-r.obs),0)/sn.length).toFixed(2),
 big:big.length,caught:big.filter(r=>r[k]>=5).length,false5:rows.filter(r=>r.obs<1&&r[k]>=5).length}};
for (const s of SEASONS) {
  const em = s.name==='2025-26'?'ecmwf_ifs':'ecmwf_ifs025';
  const E=new Map(walk(stations,obsBy,await fcs(em),s).map(r=>[r.date+r.sid,r]));
  const M=new Map(walk(stations,obsBy,await fcs('jma_msm'),s).map(r=>[r.date+r.sid,r]));
  const rows=[...E.values()].filter(r=>M.has(r.date+r.sid)).map(r=>{const m=M.get(r.date+r.sid);return {obs:r.obs,e:r.raw,m:m.raw,b:(r.raw+m.raw)/2,el:r.learned,ml:m.learned,bl:(r.learned+m.learned)/2,sid:r.sid,alt:stations[r.sid].alt}});
  console.log(s.name, em);
  for (const [k,l] of [['e','ECMWF raw'],['m','MSM raw'],['b','blend raw'],['el','ECMWF learned'],['bl','blend learned']]) console.log('  ',l.padEnd(14),JSON.stringify(st(rows,k)));
  const hi=rows.filter(r=>r.alt>=500); console.log('   mountain(대관령·태백) ECMWF',JSON.stringify(st(hi,'e')),'MSM',JSON.stringify(st(hi,'m')),'blend',JSON.stringify(st(hi,'b')));
}
console.log('--- which learned part hurts (ECMWF) ---');
for (const s of SEASONS) {
  const em = s.name==='2025-26'?'ecmwf_ifs':'ecmwf_ifs025';
  const rows=walk(stations,obsBy,await fcs(em),s).map(r=>({obs:r.obs,e:r.raw,m:r.raw,raw:r.raw,wcOnly:r.learned/r.factor,facOnly:r.raw*r.factor,all:r.learned,wc:r.wc,f:r.factor}));
  const last=rows.at(-1);
  console.log(s.name,'final wc',last.wc.toFixed(2),'factor',last.f.toFixed(2));
  for (const k of ['raw','wcOnly','facOnly','all']) console.log('  ',k.padEnd(8),JSON.stringify(st(rows,k)));
}
console.log('--- Japan wet cooling 0.47 applied in Korea? ---');
const { dayForecast } = await import('./history.mjs');
for (const s of SEASONS) {
  const em = s.name==='2025-26'?'ecmwf_ifs':'ecmwf_ifs025';
  const F=await fcs(em), M=await fcs('jma_msm'); const rows=[];
  for (let d=Date.parse(s.from); d<=Date.parse(s.to); d+=86400000) { const D=new Date(d).toISOString().slice(0,10);
    for (const [sid,st0] of Object.entries(stations)) { const o=obsBy[sid]?.days?.[D]; if(!o||o.snow===null||!F[sid]||!M[sid]) continue;
      const a=dayForecast(F[sid],D,st0.alt,0), b=dayForecast(F[sid],D,st0.alt,0.47), m=dayForecast(M[sid],D,st0.alt,0), mb=dayForecast(M[sid],D,st0.alt,0.47); if(!a||!b||!m||!mb) continue;
      rows.push({alt:st0.alt,obs:o.snow,e:a.snow,m:m.snow,wc:b.snow,bl:(a.snow+m.snow)/2,blwc:(b.snow+mb.snow)/2}); } }
  for (const k of ['e','wc','bl','blwc']) console.log('  ',s.name,k.padEnd(5),JSON.stringify(st(rows,k)),'mountain',JSON.stringify(st(rows.filter(r=>r.alt>=500),k)));
}
console.log('--- wet-day temperature error (forecast - KMA), daily mean, days with >=5 mm ---');
for (const s of SEASONS) for (const em of [s.name==='2025-26'?'ecmwf_ifs':'ecmwf_ifs025','jma_msm']) {
  const F=await fcs(em); const g={low:[],mtn:[]};
  for (let d=Date.parse(s.from); d<=Date.parse(s.to); d+=86400000) { const D=new Date(d).toISOString().slice(0,10);
    for (const [sid,st0] of Object.entries(stations)) { const o=obsBy[sid]?.days?.[D]; if(!o||!(o.p>=5)||!Number.isFinite(o.t)||!F[sid]) continue;
      const a=dayForecast(F[sid],D,st0.alt,0); if(!a) continue; (st0.alt>=500?g.mtn:g.low).push(a.tMean-o.t); } }
  const m=l=>l.length?(l.reduce((a,x)=>a+x,0)/l.length).toFixed(2):'-';
  console.log('  ',s.name,em.padEnd(13),'low n',g.low.length,'err',m(g.low),' mountain n',g.mtn.length,'err',m(g.mtn));
}
