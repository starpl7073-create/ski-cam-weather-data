// Every webcam the site can show, from the site files (YouTube: all candidates, live or not): node scripts/webcams/inventory.cjs <site dist/client folder>
const fs=require('fs');const D=process.argv[2]+'/';
const html=fs.readFileSync(D+'index.html','utf8');
const grab=name=>{const m=html.match(new RegExp('const '+name+'=([\\s\\S]*?);\\n'));return m?eval('('+m[1]+')'):null};
const resorts=grab('resorts'),links=grab('resortWebcamLinks');
let yt=null;try{yt=grab('youtubeWebcams')}catch(e){}
const g=fs.readFileSync(D+'webcam-gallery.js','utf8');const gallery=eval('('+g.slice(g.indexOf('{'),g.lastIndexOf('}')+1)+')');
const cam=eval('('+fs.readFileSync(D+'camera-resorts.js','utf8').replace(/^const cameraResorts\s*=\s*/,'').replace(/;\s*$/,'')+')');
const ds=fs.readFileSync(D+'domestic-cameras.js','utf8');const dom=eval('('+ds.slice(ds.indexOf('{'),ds.indexOf('\n};')+2)+')');
const jy=JSON.parse(fs.readFileSync(__dirname+'/../../data/jp_youtube_webcams.json','utf8'));
const streams=JSON.parse(fs.readFileSync(D+'korea-webcam-streams.json','utf8'));
const items=[];
for(const r of resorts){
  const add=(kind,url,label='')=>items.push({id:r.id,name:r.name,country:r.country,kind,url,label});
  if(links[r.id])add('link',links[r.id]);
  else if(r.country==='kr'&&r.url)add('link',r.url,'resort url');
  for(const c of gallery[r.id]||[])add(c[2],c[3],c[0]);
  for(const c of jy.resorts?.[r.id]||[])add('youtube',Array.isArray(c)?c[0]:c.youtube,Array.isArray(c)?c[1]:(c.ko||''));
  if(yt?.[r.id])add('youtube',yt[r.id],'youtubeWebcams');
  for(const s of streams.sources?.[r.id]||[])add('stream',s,'');
}
console.log(JSON.stringify({resorts:resorts.length,withAny:new Set(items.map(i=>i.id)).size,byKind:items.reduce((a,i)=>(a[i.kind]=(a[i.kind]||0)+1,a),{}),noCam:resorts.filter(r=>!items.some(i=>i.id===r.id)).length}));
fs.writeFileSync(__dirname+'/../../webcams/inventory.json',JSON.stringify({items,cameraResorts:cam},null,0));
