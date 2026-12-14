// Korea, our exact factory replayed (ECMWF archive + pressure levels) vs MSM vs the blend, KMA truth.
//   node scripts/backtest/kr-replay-compare.mjs
import { readFile, readdir } from 'node:fs/promises';
process.env.BT_DIR='backtest/kr';
const { replayWalk, stats } = await import('./replay.mjs');
const { SEASONS, dayForecast } = await import('./history.mjs');
const D=new URL('../../backtest/kr/', import.meta.url).pathname, rj=async p=>JSON.parse(await readFile(p,'utf8'));
const { stations } = await rj(D+'stations.json');
const obsBy={}; for (const f of await readdir(D+'obs')) { const o=await rj(D+'obs/'+f); obsBy[o.sid]=o; }
const msm={}; for (const f of await readdir(D+'fc/jma_msm')) { const x=await rj(D+'fc/jma_msm/'+f); msm[x.sid]=x; }
const files=(await readdir(D+'replay')).sort();
for (const s of SEASONS) {
  const days={}; for (const f of files){const d=f.slice(0,10); if(d>=s.from&&d<=s.to) days[d]=await rj(D+'replay/'+f);}
  const rows=replayWalk(stations,obsBy,days).map(r=>{const m=dayForecast(msm[r.sid],r.date,stations[r.sid].alt);return m?{...r,msm:m.snow,blendRaw:(r.raw+m.snow)/2,mtn:stations[r.sid].alt>=500}:null}).filter(Boolean);
  // same snowy-day set for every column: obs or any forecast >= 3
  const fair=(l,k)=>{const x=l.map(r=>({...r,raw0:r.raw,raw:Math.max(r.raw,r.msm)}));return stats(x.map(r=>({...r,[k]:r[k]==null?r.raw0:r[k]})),k)};
  const fix=(l)=>l.map(r=>({...r,factory:r.raw}));
  console.log(s.name);
  for (const k of ['factory','msm','blendRaw']) { const l=fix(rows); console.log('  ',k.padEnd(9),JSON.stringify(fair(l,k)),' mountain',JSON.stringify(fair(l.filter(r=>r.mtn),k))); }
}
