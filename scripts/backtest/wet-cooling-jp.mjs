// Japan wet cooling: blend error with 0 / 0.2 / 0.47 / 0.7 °C (JMA truth, factory replay).
import { readFile, readdir } from 'node:fs/promises';
const R=new URL('../../', import.meta.url).pathname;
const { dailyAt, regionOf } = await import(R+'scripts/forecast/score.mjs');
const { corrected } = await import(R+'scripts/backtest/replay.mjs');
const { dayForecast } = await import(R+'scripts/backtest/history.mjs');
const rj=async p=>JSON.parse(await readFile(p,'utf8'));
const { stations } = await rj(R+'backtest/stations.json');
const obsBy={}; for (const f of await readdir(R+'backtest/obs')) { const o=await rj(R+'backtest/obs/'+f); obsBy[o.sid]=o; }
const msm={}; for (const f of await readdir(R+'backtest/fc/jma_msm')) { const x=await rj(R+'backtest/fc/jma_msm/'+f); msm[x.sid]=x; }
const W=[0,0.2,0.47,0.7]; const rows=[];
for (const f of (await readdir(R+'backtest/replay')).sort()) {
  const day=await rj(R+'backtest/replay/'+f), D=day.date;
  for (const [sid,s] of Object.entries(stations)) {
    const e=day.stations[sid], o=obsBy[sid]?.days?.[D]; if(!e||!o||o.snow===null||!msm[sid]) continue;
    const r={season:D<'2025-07'?'24-25':'25-26',obs:o.snow,region:regionOf([s.lat,s.lon]),hill:s.alt>=300};
    let ok=true;
    for (const w of W){const a=dailyAt(corrected(e,{wc:w}),s.alt)[D];const m=dayForecast(msm[sid],D,s.alt,w);if(!a||!m){ok=false;break}r['e'+w]=a[0];r['b'+w]=(a[0]+m.snow)/2;r['m'+w]=m.snow;}
    if(ok) rows.push(r);
  }
}
const st=(l,k)=>{const sn=l.filter(r=>Math.max(r.obs,r.e0,r.m0)>=3);return `${(sn.reduce((a,r)=>a+Math.abs(r[k]-r.obs),0)/sn.length).toFixed(2)} (fc ${Math.round(sn.reduce((a,r)=>a+r[k],0))}/obs ${Math.round(sn.reduce((a,r)=>a+r.obs,0))}, false ${l.filter(r=>r.obs<1&&r[k]>=5).length})`};
for (const season of ['24-25','25-26']) for (const [lab,sel] of [['all',r=>true],['hill>=300m',r=>r.hill],['low',r=>!r.hill]]) {
  const l=rows.filter(r=>r.season===season&&sel(r));
  console.log(season,lab.padEnd(10),W.map(w=>`wc${w}: blend ${st(l,'b'+w)}`).join(' | '));
}
