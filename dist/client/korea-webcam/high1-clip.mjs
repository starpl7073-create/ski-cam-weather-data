// Remux the latest contiguous High1 camera segments locally. No re-encoding
// or persistent recording. mux.js 6.3.0 (Apache 2.0), see mux-LICENSE.txt.
export function playlistFiles(text, pattern) {
  const lines = text.trim().split(/\r?\n/);
  const files = lines.filter(line => line && !line.startsWith('#'));
  if (lines[0] !== '#EXTM3U' || !files.length || files.some(file => !pattern.test(file))) {
    throw Error('Invalid camera playlist');
  }
  return files;
}

export function latestSegments(text) {
  const files = playlistFiles(text, /^media_w\d+_\d+\.ts$/);
  const last = files.at(-1);
  const [,prefix,n] = last.match(/^(media_w\d+_)(\d+)\.ts$/);
  if (files.at(-2) === prefix+(Number(n)-1)+'.ts' &&
      !text.slice(text.lastIndexOf(files.at(-2))).includes('#EXT-X-DISCONTINUITY')) {
    return files.slice(-2);
  }
  return [last];
}

// Prefer a full pair in time order. One bad or slow HTTP response must
// not throw away the other independently decodable segment.
export async function availablePackets(tasks,signal,grace=1200) {
  const ready=[];
  const pending=tasks.map(async (task,i)=>ready[i]=await task);
  await Promise.any(pending);
  let timer;
  try {
    await Promise.race([Promise.allSettled(pending),new Promise(done=>{timer=setTimeout(done,grace)})]);
  } finally {
    clearTimeout(timer);
  }
  if (signal.aborted) throw Error('Cancelled');
  return ready.filter(Boolean);
}

// The camera origin sends ~90 KB/s per connection, so a 1.1 MB block came
// close to the relay's 15 s socket limit. Use ~385 KB blocks, several at once.
const blockSize=188*2048, parallelBlocks=6;
export async function cameraSegment(url,signal) {
  async function block(start,knownSize) {
    const end=Math.min(start+blockSize,knownSize||Infinity)-1;
    const request=()=>fetch(url,{signal,cache:'no-store',redirect:'error',
      headers:{Range:'bytes='+start+'-'+end}});
    let response=await request();
    if (!signal?.aborted && [502,503,504].includes(response.status)) {
      await new Promise(resolve=>setTimeout(resolve,350));
      response=await request();
    }
    const span=response.headers.get('Content-Range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    const size=Number(span?.[3]);
    if(response.status!==206 || !span || size<=start || size%188 || size>12*1024*1024 ||
       (knownSize && size!==knownSize) || Number(span[1])!==start ||
       Number(span[2])!==Math.min(end,size-1)) throw Error('Invalid camera range');
    const data=new Uint8Array(await response.arrayBuffer());
    if(data.length!==Math.min(size-start,blockSize)||data[0]!==0x47) throw Error('Invalid TS');
    return {data,size};
  }
  const {data,size}=await block(0);
  const bytes=new Uint8Array(size);
  bytes.set(data);
  const starts=[];
  for(let start=blockSize;start<size;start+=blockSize)starts.push(start);
  let next=0;
  const worker=async()=>{
    while(next<starts.length){
      const i=starts[next++];
      bytes.set((await block(i,size)).data,i);
    }
  };
  await Promise.all(Array.from({length:Math.min(parallelBlocks,starts.length)},worker));
  return bytes;
}

export async function high1Clip(channel, signal) {
  if (!/^(?:[1-9]|1[0-8])$/.test(channel)) throw Error('Invalid channel');
  const read = async file => {
    const response = await fetch('/api/webcam-media/high1/'+channel+'/'+file,
      {signal,cache:'no-store',redirect:'error'});
    if (response.status !== 200) throw Error('Camera unavailable');
    return response;
  };
  const [master] = await Promise.all([
    read('playlist.m3u8').then(r=>r.text()), import('./mux-mp4-6.3.0.min.js')
  ]);
  const [list] = playlistFiles(master, /^chunklist_w\d+\.m3u8$/);
  // The origin's total bandwidth is shared. Fetch only the newest segment
  // (about 10 s) so it is not slowed by a second download.
  const segments = latestSegments(await (await read(list)).text()).slice(-1);
  if (signal.aborted) throw Error('Cancelled');
  const downloads=new AbortController();
  const cancel=()=>downloads.abort();
  signal.addEventListener('abort',cancel,{once:true});
  let packets;
  try {
    packets = await availablePackets(segments.map(file=>
      cameraSegment('/api/webcam-media/high1/'+channel+'/'+file,downloads.signal)),signal);
  } finally {
    signal.removeEventListener('abort',cancel);
    cancel();
  }
  const muxer = new globalThis.muxjs.Transmuxer();
  const output = [];
  muxer.on('data', part => {
    if (!output.length) output.push(part.initSegment);
    output.push(part.data);
  });
  for (const packet of packets) muxer.push(packet);
  muxer.flush();
  if (output.length!==2) throw Error('Expected one video track');
  return new Blob([progressiveMP4(...output)],{type:'video/mp4'});
}

// mux.js emits a fragmented MP4 for MediaSource. For standalone playback
// create a seekable file with a finite duration and a front-loaded sample
// index. Only accept the pinned muxer's single 90 kHz AVC track layout.
function view(bytes) {
  return new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
}
function child(bytes,name,start=8) {
  const data=view(bytes);
  for (let i=start; i+8<=bytes.length;) {
    const size=data.getUint32(i);
    if (size<8 || size>bytes.length-i) throw Error('Invalid MP4 size');
    if (String.fromCharCode(...bytes.subarray(i+4,i+8))===name) return bytes.subarray(i,i+size);
    i+=size;
  }
  throw Error('Missing '+name);
}
function words(...numbers) {
  const bytes=new Uint8Array(numbers.length*4), data=view(bytes);
  numbers.forEach((n,i)=>data.setUint32(i*4,n));
  return bytes;
}
function box(name,...parts) {
  const size=parts.reduce((n,part)=>n+part.length,8);
  const bytes=new Uint8Array(size);
  view(bytes).setUint32(0,size);
  bytes.set(new TextEncoder().encode(name),4);
  let offset=8;
  for (const part of parts) {
    bytes.set(part,offset);
    offset+=part.length;
  }
  return bytes;
}
export function progressiveMP4(init,fragment) {
  const ftyp=child(init,'ftyp',0), moov=child(init,'moov',0);
  const trak=child(moov,'trak'), mdia=child(trak,'mdia'), minf=child(mdia,'minf');
  const stsd=child(child(minf,'stbl'),'stsd');
  const mvhd=child(moov,'mvhd').slice(),tkhd=child(trak,'tkhd').slice(),mdhd=child(mdia,'mdhd').slice();
  const mdat=child(fragment,'mdat',0);
  const run=view(child(child(child(fragment,'moof',0),'traf'),'trun'));
  const n=run.getUint32(12);
  if (!n || n>3600 || run.getUint32(8)!==0xf01 || run.byteLength!==20+16*n ||
      view(mdhd).getUint32(20)!==90000 || view(mvhd).getUint32(20)!==90000 ||
      view(stsd).getUint32(20)!==0x61766331) throw Error('Unsupported MP4 track');
  const sizes=[], keys=[], times=[], offsets=[];
  let duration=0, bytes=0;
  for (let i=0;i<n;i++) {
    const pos=20+i*16, delta=run.getUint32(pos), size=run.getUint32(pos+4);
    if (!size || !delta || delta>90000) throw Error('Invalid sample');
    sizes.push(size);
    times.push(1,delta);
    offsets.push(1,run.getUint32(pos+12));
    if (!(run.getUint32(pos+8)&0x10000)) keys.push(i+1);
    duration+=delta;
    bytes+=size;
  }
  if (keys[0]!==1 || bytes!==mdat.length-8) throw Error('Invalid camera data');
  view(mvhd).setUint32(24,duration);
  view(tkhd).setUint32(28,duration);
  view(mdhd).setUint32(24,duration);
  const samples=box('stbl',stsd,box('stts',words(0,n,...times)),box('ctts',words(0,n,...offsets)),
    box('stss',words(0,keys.length,...keys)),box('stsc',words(0,1,1,n,1)),
    box('stsz',words(0,0,n,...sizes)),box('stco',words(0,1,0)));
  const info=box('minf',child(minf,'vmhd'),child(minf,'dinf'),samples);
  const media=box('mdia',mdhd,child(mdia,'hdlr'),info);
  const header=box('moov',mvhd,box('trak',tkhd,media));
  // The final word of the final stco box points to the first video byte.
  view(header).setUint32(header.length-4,ftyp.length+header.length+8);
  const file=new Uint8Array(ftyp.length+header.length+mdat.length);
  file.set(ftyp);
  file.set(header,ftyp.length);
  file.set(mdat,ftyp.length+header.length);
  return file;
}
