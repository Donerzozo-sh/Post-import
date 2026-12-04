function parsePost(input){
  const invalid=()=>new Error('请输入 Instagram 帖子 / Reels 或 Threads 单帖链接。');
  if(typeof input!=='string' || input.length>2000) throw invalid();
  const raw=input.trim();
  const match=raw.match(/https?:\/\/[^\s<>"，。！？；）]+/i);
  let u; try{u=new URL(match?match[0]:raw);}catch{throw invalid();}
  if(u.protocol!=='https:' || u.port || u.username || u.password) throw invalid();
  let m;
  if(/^(www\.)?instagram\.com$/i.test(u.hostname)){
    m=u.pathname.match(/^\/(?:[A-Za-z0-9_.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{3,64})\/?$/);
    if(!m) throw invalid();
    const kind=m[1]==='p'?'p':'reel';
    return {platform:'Instagram',kind,id:m[2],url:'https://www.instagram.com/'+kind+'/'+m[2]+'/'};
  }
  if(/^(www\.)?threads\.(net|com)$/i.test(u.hostname)){
    m=u.pathname.match(/^\/(@[A-Za-z0-9_.]+\/post|t)\/([A-Za-z0-9_-]{3,64})\/?$/);
    if(!m) throw invalid();
    return {platform:'Threads',kind:'post',id:m[2],url:'https://www.threads.com/'+m[1]+'/'+m[2]};
  }
  throw invalid();
}
const str=(...args)=>args.find(v=>typeof v==='string'&&v.trim())||'';
const arr=v=>Array.isArray(v)?v:[];
function mediaUrl(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u.href:'';}catch{return '';}}
const urlOf=x=>typeof x==='string'?x:str(x?.url,x?.src,x?.mediaUrl,x?.imageUrl,x?.videoUrl,x?.image_url,x?.video_url,x?.displayUrl,x?.thumbnailUrl,x?.storedUrl,x?.uri);
function matchPost(p,r){
  if(!r||r.type==='error'||r.error||r.isPrivate===true||r.private===true) return false;
  if([r.code,r.shortCode,r.shortcode].some(v=>v===p.id)) return true;
  return [r.url,r.permalink,r.inputUrl].some(v=>{try{const a=parsePost(v);return a.platform===p.platform&&a.id===p.id;}catch{return false;}});
}
function normalize(p,r){
  const media=[], seen=new Set();
  const add=(type,raw,poster='')=>{
    const url=mediaUrl(raw);
    if(!url || seen.has(url)) return;
    seen.add(url);
    media.push({type,url,...(mediaUrl(poster)?{poster:mediaUrl(poster)}:{})});
  };
  const item=x=>{
    if(!x)return;
    const type=str(x.type,x.mediaType,x.media_type).toLowerCase();
    const video=str(x.videoUrl,x.video_url,...arr(x.video_versions).map(urlOf),type.includes('video')?urlOf(x):'');
    const image=str(x.displayUrl,x.imageUrl,x.image_url,x.thumbnailUrl,x.thumbnail_url,...arr(x.image_versions2?.candidates).map(urlOf),type.includes('image')?urlOf(x):'');
    if(video) add('video',video,image);
    else if(image) add('image',image);
    else if(typeof x==='string') add(/\.mp4(?:[?#]|$)/i.test(x)?'video':'image',x);
  };
  const children=[r.childPosts,r.carouselMedia,r.carousel_media,r.children?.data,r.children,r.media].find(v=>arr(v).length);
  if(children) arr(children).forEach(item);
  if(!media.length){
    const videos=arr(r.videos), images=arr(r.images);
    if(p.platform==='Threads' && (videos.length || images.length)){
      const list=[...images.map(x=>({x,t:'image'})),...videos.map(x=>({x,t:'video'}))];
      if(list.every(({x})=>Number.isFinite(x?.position??x?.index))) list.sort((a,b)=>(a.x.position??a.x.index)-(b.x.position??b.x.index));
      const posters=new Set(videos.map(v=>mediaUrl(str(v?.thumbnailUrl,v?.thumbnail_url,v?.imageUrl))).filter(Boolean));
      for(const {x,t} of list) if(t==='video'||!posters.has(mediaUrl(urlOf(x)))) add(t,urlOf(x),str(x?.thumbnailUrl,x?.thumbnail_url,x?.imageUrl));
    }else if(p.platform==='Instagram' && /sidecar|carousel/i.test(r.type||'') && images.length){
      images.forEach(x=>add('image',urlOf(x)));
    }else{
      item(r);
      if(!media.length) images.forEach(x=>add('image',urlOf(x)));
    }
  }
  const expected=Number(r.carouselCount)||arr(children).length||0;
  const warnings=[];
  if(expected>media.length || (p.platform==='Instagram' && /sidecar|carousel/i.test(r.type||'') && !arr(children).length)) warnings.push('轮播可能不完整，请与原帖核对。');
  const author=str(r.ownerUsername,r.username,r.owner?.username,r.user?.username,r.author?.username);
  return {platform:p.platform,id:p.id,sourceUrl:p.url,author,authorName:str(r.ownerFullName,r.fullName,r.author?.fullName),publishedAt:str(r.timestamp,r.createdAt,r.takenAt),caption:str(r.caption,r.text,r.caption?.text),media,warnings,extractedAt:new Date().toISOString()};
}
const $=id=>document.getElementById(id);
let current=null;
let token='';
let localConnected=false;
const isLocalHttp=location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname);
function updateState(){
  $('connection').textContent=(localConnected||token)?'提取已配置':'预览模式';
  $('connection').classList.toggle('live',Boolean(localConnected||token));
  $('disconnect').hidden=!token;
}
$('connect').onclick=()=>{
  const value=$('token').value.trim();
  if(!value){msg('请先输入 Apify API Token。',true);return;}
  token=value;$('token').value='';updateState();$('config').open=false;msg('已为当前标签页启用提取。凭证会在首次提取时验证。');$('post-url').focus();
};
$('disconnect').onclick=()=>{token='';updateState();msg('已从当前标签页移除 Token。');};
$('token').onkeydown=e=>{if(e.key==='Enter')$('connect').click();};
async function extract(post){
  if(localConnected){
    const res=await fetch('/api/extract',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:post.url})});
    const data=await res.json();if(!res.ok)throw new Error(data.error);return data;
  }
  const ig=post.platform==='Instagram';
  const actor=ig?'apify~instagram-scraper':'instagram-data-api~threads-scraper';
  const body=ig?{directUrls:[post.url],resultsType:post.kind==='reel'?'reels':'posts',resultsLimit:1}:{postUrls:[post.url],maxRepliesPerPost:0,maxItems:1};
  const res=await fetch('https://api.apify.com/v2/acts/'+actor+'/run-sync-get-dataset-items?timeout=90&maxItems=1',{
    method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(98000)
  });
  if(res.status===401||res.status===403){token='';updateState();$('config').open=true;throw new Error('Apify 拒绝了这次请求。请检查 Token 是否有效，以及账号是否有运行权限。');}
  if(res.status===402||res.status===429)throw new Error('Apify 额度或频率受限，请查看控制台。');
  if(!res.ok)throw new Error('提取服务未返回结果（'+res.status+'）。请查看 Apify 运行记录。');
  const rows=await res.json(), row=Array.isArray(rows)&&rows.find(r=>matchPost(post,r));
  if(!row)throw new Error('没提取到该帖。它可能已删除、非公开，或服务暂时没有返回结果。');
  const data=normalize(post,row);
  if(!data.caption&&!data.media.length)throw new Error('找到了帖子，但服务没有返回文案或素材。');
  return data;
}
function msg(value='',error=false){const el=$('notice');el.hidden=!value;el.textContent=value;el.classList.toggle('error',error);}
function clear(){current=null;$('result').hidden=true;$('embed').hidden=true;$('frame').removeAttribute('src');}
function actionBusy(b){['submit','demo','preview'].forEach(id=>$(id).disabled=b);$('form').setAttribute('aria-busy',String(b));$('post-url').readOnly=b;$('submit').textContent=b?'正在提取…':'提取内容';}
function sourceLink(el,url){el.href=url;}
function dateLabel(v){const d=new Date(v);return v&&!Number.isNaN(+d)?new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short'}).format(d):'未返回';}
function render(data,example=false){
  current={data,example};
  $('result-label').textContent=example?'示例数据 · 非真实提取':data.platform.toUpperCase();
  $('result').hidden=false;
  $('source').hidden=example;
  if(!example) sourceLink($('source'),data.sourceUrl);
  $('caption').textContent=data.caption||'这条帖子没有返回文案。';
  $('copy').disabled=!data.caption;
  $('author').value=data.author?'@'+data.author:'未返回';
  $('creator').value='';
  $('date').value=dateLabel(data.publishedAt);
  $('count').textContent=String(data.media.length).padStart(2,'0')+' ITEMS';
  const list=$('media');list.replaceChildren();
  if(!data.media.length){const p=document.createElement('p');p.className='muted';p.textContent='未返回图片或视频。这可能是一条纯文字帖。';list.append(p);}
  data.media.forEach((item,i)=>{
    const f=document.createElement('figure'), wrapper=document.createElement('div'), desc=document.createElement('figcaption'), label=document.createElement('span');
    wrapper.className='visual';label.className='mono';
    const vid=item.type==='video';
    label.textContent=String(i+1).padStart(2,'0')+' / '+(vid?'VIDEO':'IMAGE');
    const el=document.createElement(vid?'video':'img');
    if(vid){el.controls=true;el.playsInline=true;el.preload='metadata';if(item.poster)el.poster=item.poster;}else{el.alt='帖子图片 '+(i+1);el.loading='lazy';el.referrerPolicy='no-referrer';}
    el.onerror=()=>{const note=document.createElement('span');note.textContent='预览不可用';note.className='muted';wrapper.replaceChildren(note);};
    el.src=item.url;wrapper.append(el);desc.append(label);
    if(!example){const a=document.createElement('a');a.target='_blank';a.rel='noopener noreferrer';a.href=item.url;a.textContent='打开素材';desc.append(a);}
    f.append(wrapper,desc);list.append(f);
  });
  if(data.warnings?.length) msg(data.warnings.join(' '));
}
$('form').addEventListener('submit',async e=>{
  e.preventDefault();clear();msg();
  const field=$('post-url');
  if(!field.value.trim()){msg('请先粘贴一个帖子链接。',true);field.focus();return;}
  let post;try{post=parsePost(field.value);}catch(error){msg('链接未识别。请打开原帖，把浏览器地址栏里的链接复制过来。',true);field.focus();return;}
  const pending=$('token').value.trim();
  if(!localConnected&&!token&&pending){token=pending;$('token').value='';updateState();}
  if(!localConnected&&!token){$('config').open=true;msg('没有开始提取：请先在下方粘贴 Apify API Token，再点「提取内容」。不填也可点「原帖预览」。',true);$('token').focus();return;}
  actionBusy(true);msg('正在提取，请保留此页面。最多等待约 100 秒。');
  try{
    const d=await extract(post);msg();render(d);
  }catch(err){msg(err.name==='TimeoutError'?'提取超时。请先检查 Apify 运行记录，再决定是否重试。':(err instanceof TypeError)?'浏览器没有连上 api.apify.com。请检查网络，再重试。':err.message,true);}
  finally{actionBusy(false);}
});
$('preview').onclick=()=>{
  clear();msg();
  let post;try{post=parsePost($('post-url').value);}catch(e){msg(e.message,true);return;}
  const ig=post.platform==='Instagram';
  const embedUrl=post.url+(ig?'embed/captioned/':'/embed');
  sourceLink($('embed-link'),post.url);
  $('frame').src=embedUrl;
  $('embed').hidden=false;
};
const palette=['#c5db63','#e36742','#8685d6'];
function svg(n,color){
  return 'data:image/svg+xml;charset=UTF-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800"><rect width="800" height="800" fill="'+color+'"/><g fill="none" stroke="#1a1a18" stroke-width="2"><circle cx="400" cy="385" r="'+(180+n*35)+'"/><circle cx="400" cy="385" r="138"/><path d="M0 385h800M400 0v800"/></g><text x="45" y="730" font-size="56" font-family="monospace" fill="#1a1a18">FORM / 0'+n+'</text></svg>');
}
$('demo').onclick=()=>{
 clear();msg();render({platform:'Instagram',id:'DEMO',sourceUrl:'',author:'underoom.sample',publishedAt:'2026-12-03T03:00:00Z',caption:'FORM STUDIES / 01–03\n\n一组关于形状、色彩和构图的虚构设计练习。这里演示轮播素材、原文和署名的呈现效果。',media:palette.map((c,i)=>({type:'image',url:svg(i+1,c)}))},true);
};
$('copy').onclick=async()=>{
  const text=current.data.caption;
  try{await navigator.clipboard.writeText(text);msg('已复制原文。');}
  catch{const range=document.createRange();range.selectNodeContents($('caption'));const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);msg('已选中文案，请按 Ctrl/Cmd + C 复制。');}
};
$('export').onclick=()=>{
  const {data,example}=current, payload={...data,originalCreator:$('creator').value.trim()||null,isDemo:example};
  if(example) payload.media=data.media.map(item=>({type:item.type,demo:true}));
  const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)+'\n'],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='underoom-'+data.platform.toLowerCase()+'-'+data.id+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
};
updateState();
if(isLocalHttp) fetch('/api/status').then(r=>r.json()).then(({connected})=>{localConnected=Boolean(connected);updateState();}).catch(()=>{});
