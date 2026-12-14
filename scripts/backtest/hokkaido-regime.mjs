// Hokkaido west cold outbreaks: per-station under-forecast and the best factor in the blend (JMA truth, factory replay).
import { readFile, readdir } from 'node:fs/promises';
const R=new URL('../../', import.meta.url).pathname;
const { dailyAt, inRegimeBox, regionOf } = await import(R+'scripts/forecast/score.mjs');
const { corrected } = await import(R+'scripts/backtest/replay.mjs');
const { SEASONS, dayForecast } = await import(R+'scripts/backtest/history.mjs');
const rj=async p=>JSON.parse(await readFile(p,'utf8'));
const { stations } = await rj(R+'backtest/stations.json');
const obsBy={}; for (const f of await readdir(R+'backtest/obs')) { const o=await rj(R+'backtest/obs/'+f); obsBy[o.sid]=o; }
const msm={}; for (const f of await readdir(R+'backtest/fc/jma_msm')) { const x=await rj(R+'backtest/fc/jma_msm/'+f); msm[x.sid]=x; }
const box=Object.entries(stations).filter(([,s])=>regionOf([s.lat,s.lon])==='hokkaido'&&inRegimeBox([s.lat,s.lon]));
console.log('box stations',box.map(([id,s])=>s.name+'('+s.alt+')').join(' '));
const rows=[];
for (const f of (await readdir(R+'backtest/replay')).sort()) {
  const day=await rj(R+'backtest/replay/'+f), D=day.date;
  for (const [sid,s] of box) {
    const e=day.stations[sid], o=obsBy[sid]?.days?.[D]; if(!e||!o||o.snow===null) continue;
    const r=dailyAt(e,s.alt)[D]; if(!r) continue;
    const m=msm[sid]?dayForecast(msm[sid],D,s.alt):null; if(!m) continue;
    const by={}; for (const k of [1,1.25,1.5,1.75,2,2.25]) by[k]=dailyAt(corrected(e,{cold:k,box:true}),s.alt)[D][0];
    rows.push({D,sid,season:D<'2025-07'?'24-25':'25-26',obs:o.snow,raw:r[0],coldH:r[5],tmean:r[3],msm:m.snow,by});
  }
}
const mae=(l,f)=>l.length?(l.reduce((a,r)=>a+Math.abs(f(r)-r.obs),0)/l.length).toFixed(2):'-';
const sum=(l,f)=>Math.round(l.reduce((a,r)=>a+f(r),0));
for (const [lab,sel] of [['cold days (>=6h 850<=-12)',r=>r.coldH>=6],['other days',r=>r.coldH<6]]) {
  for (const season of ['24-25','25-26']) {
    const l=rows.filter(r=>r.season===season&&sel(r)&&Math.max(r.obs,r.raw,r.msm)>=3);
    console.log(lab,season,'n',l.length,'obs',sum(l,r=>r.obs),'ECMWF raw',sum(l,r=>r.raw),'MSM',sum(l,r=>r.msm));
    for (const k of [1,1.25,1.5,1.75,2,2.25]) console.log('   k',k,'ECMWF×k',mae(l,r=>r.by[k]),' blend(ECMWF×k,MSM)',mae(l,r=>(r.by[k]+r.msm)/2),' blend×k',mae(l,r=>(r.raw+r.msm)/2*(r.coldH>=6?k:1)));
  }
}
console.log('--- per station, cold days with obs or fc >= 3: obs/ECMWF, obs/MSM by season ---');
for (const [sid,s] of box) {
  const out=[s.name.padEnd(5),String(s.alt).padStart(4)];
  for (const season of ['24-25','25-26']) {
    const l=rows.filter(r=>r.sid===sid&&r.season===season&&r.coldH>=6&&Math.max(r.obs,r.raw,r.msm)>=3);
    const o=sum(l,r=>r.obs),e=sum(l,r=>r.raw),m=sum(l,r=>r.msm);
    out.push(`${season} n${String(l.length).padStart(2)} obs${String(o).padStart(4)} E×${(o/e).toFixed(2)} M×${(o/m).toFixed(2)}`);
  }
  console.log(out.join('  '));
}
console.log('--- mountain box stations (alt>=150: 倶知安 喜茂別 夕張 小金湯 登別) ---');
const alt=Object.fromEntries(box.map(([id,s])=>[id,s.alt]));
for (const [lab,sel] of [['cold',r=>r.coldH>=6],['not cold',r=>r.coldH<6]]) for (const season of ['24-25','25-26']) {
  const l=rows.filter(r=>alt[r.sid]>=150&&r.season===season&&sel(r)&&Math.max(r.obs,r.raw,r.msm)>=3);
  const line=[lab,season,'n',l.length,'obs',sum(l,r=>r.obs),'E',sum(l,r=>r.raw),'M',sum(l,r=>r.msm)];
  for (const k of [1,1.5,2,2.25]) line.push(`k${k}: blend ${mae(l,r=>(r.by[k]+r.msm)/2)}`);
  line.push('blend both×1.5 '+mae(l,r=>(r.by[1.5]+r.msm*1.5)/2));
  console.log(line.join(' '));
}
