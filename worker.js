
const domains = ['cdninstagram.com','fbcdn.net','fbsbx.com','twimg.com'];
const mediaTypes = new Set(['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm']);
const mediaLimit = 100 * 1024 ** 2;

async function media(request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin)
    return new Response('Invalid origin',{status:403});
  const raw = await request.text();
  if (raw.length > 8000) return new Response('Request too long',{status:413});
  let target;
  try { target = new URL(JSON.parse(raw).url); }
  catch { return new Response('Invalid media URL',{status:400}); }
  if(target.protocol !== 'https:' || target.port || target.username || target.password ||
     !domains.some(domain=>target.hostname === domain || target.hostname.endsWith('.'+domain)))
    return new Response('Unsupported media host',{status:400});
  const upstream = await fetch(target,{redirect:'manual',signal:AbortSignal.timeout(45000)});
  const type = (upstream.headers.get('content-type')||'').split(';')[0].toLowerCase();
  if(!upstream.ok || !upstream.body || !mediaTypes.has(type))
    return new Response('Media unavailable',{status:502});
  if(Number(upstream.headers.get('content-length')) > mediaLimit)
    return new Response('Media too large',{status:413});
  let length=0;
  const body=upstream.body.pipeThrough(new TransformStream({
    transform(chunk, controller){
      length+=chunk.byteLength;
      if(length>mediaLimit){controller.error(new Error('Media too large'));return;}
      controller.enqueue(chunk);
    }
  }));
  return new Response(body,{headers:{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
async function threadsLink(request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin)
    return new Response('Invalid origin',{status:403});
  const body = await request.text();
  if(body.length > 1000) return new Response('Request too long',{status:413});
  let target = new URL(JSON.parse(body).url);
  const allowed = url => url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    /^(?:www\.)?threads\.(?:com|net)$/i.test(url.hostname);
  const share = url => /^\/share\/[A-Za-z0-9_-]{3,100}\/?$/.test(url.pathname);
  if(!allowed(target) || !share(target))return new Response('Invalid share link',{status:400});
  for(let i=0;i<4;i++){
    const response=await fetch(target,{redirect:'manual',signal:AbortSignal.timeout(4000)});
    const location=response.headers.get('location');
    await response.body?.cancel();
    if(!location || response.status < 300 || response.status >= 400) break;
    target=new URL(location,target);
    if(!allowed(target))break;
    if(/^\/(?:@[A-Za-z0-9_.]+\/post|t)\/[A-Za-z0-9_-]{3,64}\/?$/.test(target.pathname))
      return Response.json({url:'https://www.threads.com'+target.pathname});
    if(!share(target))break;
  }
  return new Response('Public post not found',{status:422});
}
export default {
  async fetch(request) {
    const {pathname}=new URL(request.url);
    if(pathname==='/threads-link' && request.method==='POST'){
      try{return await threadsLink(request);}
      catch{return new Response('Share link unavailable',{status:422});}
    }
    if(pathname==='/media-download' && request.method==='POST'){
      try{return await media(request);}
      catch{return new Response('Media unavailable',{status:502});}
    }
    const asset=Object.hasOwn(assets,pathname)?assets[pathname]:null;
    if(asset && request.method==='GET')
      return new Response(asset[1],{headers:{'Content-Type':asset[0]+'; charset=utf-8'}});
    return new Response('Not found',{status:404});
  }
};
