import {high1Live} from './high1-live.mjs';
// Serve only the public media paths used by the three HTTP-only resort players.
const cameraPaths = {
  high1: { channel: /^(?:[1-9]|1[0-8])$/, base: id => 'http://59.30.12.195:1935/live/ch'+id+'.stream/' },
  o2: { channel: /^[0-7]$/, base: () => 'http://118.46.149.144:8080/ramdisk/' },
  muju: { channel: /^(?:0[1-9]|1[01])$/, base: id => 'http://muju.cache.cdn.cloudn.co.kr/mujuresort/_definst_/cam'+id+'.stream/' }
};

export async function webcamMedia(request) {
  if (request.method !== 'GET') return new Response(null,{status:405});
  const url = new URL(request.url);
  const match = /^\/api\/webcam-media\/(high1|o2|muju)\/(\d+)\/([\w.-]+)$/.exec(url.pathname);
  if (!match) return new Response(null,{status:404});
  const [,resort,channel,file] = match;
  const route = cameraPaths[resort];
  if (!route.channel.test(channel)) return new Response(null,{status:404});
  // O2's last four public player buttons use encoder channels 20–23.
  const mediaChannel = resort === 'o2' && Number(channel) >= 4 ? String(Number(channel) + 16) : channel;
  const allowed = resort==='o2'
    ? new RegExp('^(?:cam'+channel+'\\.m3u8|cam'+mediaChannel+'\\d+\\.ts)$')
    : /^(?:playlist\.m3u8|chunklist[\w-]*\.m3u8|media[\w-]*\.ts)$/;
  if (!allowed.test(file)) return new Response(null,{status:404});
  const sourceFile = resort === 'o2' && file.endsWith('.m3u8') ? 'cam'+mediaChannel+'.m3u8' : file;
  const source = new URL(sourceFile,route.base(channel));
  try {
    if(resort==='high1')return await high1Live(channel,file,(await import('cloudflare:sockets')).connect,request.headers.get('Range'));
    if (resort==='muju') {
      if (file==='playlist.m3u8') {
        const page = await fetch('http://www.mdysresort.com/guide/webcam_popup_jh.asp?cam_num='+channel,{redirect:'error'});
        if (!page.ok) throw Error();
        const html = await page.text();
        const link = /src=["'](http:\/\/muju\.cache\.cdn\.cloudn\.co\.kr\/[^"'<>]+playlist\.m3u8\?[^"'<>]+)["']/i.exec(html);
        if (!link) throw Error();
        const signed = new URL(link[1].replaceAll('&amp;','&'));
        if (signed.pathname!==source.pathname) throw Error();
        source.search=signed.search;
      } else {
        for (const key of ['e','h']) {
          const value=url.searchParams.get(key);
          if (value && /^[a-zA-Z0-9_-]{1,120}$/.test(value)) source.searchParams.set(key,value);
        }
      }
    }
    const response = await fetch(source.href,{redirect:'error',signal:AbortSignal.timeout(12000)});
    if (!response.ok) return new Response(null,{status:502});
    if (file.endsWith('.ts')) return new Response(response.body,{headers:{'Content-Type':'video/mp2t','Cache-Control':'public, max-age=10'}});
    const playlist = await response.text();
    if (!playlist.startsWith('#EXTM3U')) throw Error();
    // The resort playlists use sibling filenames, resolved by the browser under this route.
    return new Response(playlist,{headers:{'Content-Type':'application/vnd.apple.mpegurl','Cache-Control':'no-store'}});
  } catch { return new Response(null,{status:502}); }
}
