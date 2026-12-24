function parsePost(input){
  const invalid=()=>new Error('请输入 Instagram、Threads 或 X 的公开单帖链接。');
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
  if(/^(?:(?:www|mobile)\.)?(?:x\.com|twitter\.com)$/i.test(u.hostname)){
    m=u.pathname.match(/^\/(i\/web|i|[A-Za-z0-9_]{1,15})\/status\/([0-9]{1,20})(?:\/(?:photo|video)\/[0-9]+)?\/?$/);
    if(!m) throw invalid();
    return {platform:'X',kind:'post',id:m[2],url:'https://x.com/'+(m[1]==='i'?'i/web':m[1])+'/status/'+m[2]};
  }
  throw invalid();
}
const str=(...args)=>args.find(v=>typeof v==='string'&&v.trim())||'';
const arr=v=>Array.isArray(v)?v:[];
function mediaUrl(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u.href:'';}catch{return '';}}
const urlOf=x=>typeof x==='string'?x:str(x?.url,x?.src,x?.mediaUrl,x?.imageUrl,x?.videoUrl,x?.image_url,x?.video_url,x?.displayUrl,x?.thumbnailUrl,x?.storedUrl,x?.uri);
function matchPost(p,r){
  if(!r||r.type==='error'||r.error||r.isPrivate===true||r.private===true) return false;
  if(p.platform==='X' && r.status && r.status!=='OK')return false;
  if(p.platform==='X' && r.id===p.id)return true;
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
    const video=str(x.videoUrl,x.video_url,...arr(x.videoVariants).map(urlOf),...arr(x.video_versions).map(urlOf),type.includes('video')?urlOf(x):'');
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
  if(p.platform==='X'&&r.isTextTruncated===true)warnings.push('X 长帖正文可能截断，请到原帖查看全文。');
  if(expected>media.length || (p.platform==='Instagram' && /sidecar|carousel/i.test(r.type||'') && !arr(children).length)) warnings.push('轮播可能不完整，请与原帖核对。');
  const author=str(r.ownerUsername,r.username,r.owner?.username,r.user?.username,r.author?.username,r.author?.handle,r.author?.userName);
  return {platform:p.platform,id:p.id,sourceUrl:p.url,author,authorName:str(r.ownerFullName,r.fullName,r.author?.fullName,r.author?.name),publishedAt:str(r.timestamp,r.createdAt,r.takenAt),caption:str(r.fullText,r.caption,r.text,r.caption?.text),media,warnings,extractedAt:new Date().toISOString()};
}
const $=id=>document.getElementById(id);
let current=null;
let token='';
let localConnected=false;
let mergeRunning=false;
let ffmpegInstance=null;
let ffmpegLoading=null;
let mergedVideoBlob=null;
let mergedVideoName='';
const isLocalHttp=location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname);
const isGitHubPages=location.hostname.endsWith('.github.io');
function updateState(){
  $('connection').textContent=(localConnected||token)?'提取已配置':'预览模式';
  $('connection').classList.toggle('live',Boolean(localConnected||token));
  $('disconnect').hidden=!token;
}
$('connect').onclick=()=>{
  const value=$('token').value.trim();
  if(!value){msg('请先输入 Apify API Token。',true);return;}
  token=value;$('token').value='';updateState();$('config').open=false;msg('已为当前标签页启用提取。凭证会在首次提取时验证。');$('batch-links').focus();
};
$('disconnect').onclick=()=>{token='';updateState();msg('已从当前标签页移除 Token。');};
$('token').onkeydown=e=>{if(e.key==='Enter')$('connect').click();};
async function extract(post){
  if(localConnected && post.platform!=='X'){
    const res=await fetch('/api/extract',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:post.url})});
    const data=await res.json();if(!res.ok)throw new Error(data.error);return data;
  }
  const ig=post.platform==='Instagram';
  const x=post.platform==='X';
  if(x&&!token)throw new Error('提取 X 需要在网页内填写 Apify API Token。');
  const actor=x?'k-data-lab~x-tweet-scraper':ig?'apify~instagram-scraper':'instagram-data-api~threads-scraper';
  const body=x?{tweets:[post.url],threadDepth:0}:ig?{directUrls:[post.url],resultsType:post.kind==='reel'?'reels':'posts',resultsLimit:1}:{postUrls:[post.url],maxRepliesPerPost:0,maxItems:1};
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
function clear(){current=null;$('result').hidden=true;msg();updateMergeButton();}
function sourceLink(el,url){el.href=url;}
function dateLabel(v){const d=new Date(v);return v&&!Number.isNaN(+d)?new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short'}).format(d):'未返回';}
function videoItems(){return current?.data?.media?.filter(item=>item.type==='video')||[];}
function updateMergeButton(){
  const button=$('merge-videos');
  const exportButton=$('export-merged-video');
  const enabled=!current?.example&&videoItems().length>1;
  button.hidden=!enabled;
  button.disabled=!enabled||Boolean(mergeRunning);
  button.textContent=mergeRunning?'正在合并…':'合并视频';
  exportButton.hidden=!mergedVideoBlob;
  exportButton.disabled=!mergedVideoBlob;
}
function moveVideo(index,direction){
  if(!current)return;
  const media=current.data.media, videoIndexes=media.map((item,i)=>item.type==='video'?i:-1).filter(i=>i>=0);
  const position=videoIndexes.indexOf(index), next=position+direction;
  if(position<0||next<0||next>=videoIndexes.length)return;
  const target=videoIndexes[next];
  [media[index],media[target]]=[media[target],media[index]];
  saveCreator();
  render(current.data,current.example);
  $('creator').value=selectedJob?.creator||'';
}
function render(data,example=false){
  mergedVideoBlob=null;mergedVideoName='';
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
    if(vid&&!example&&data.media.filter(entry=>entry.type==='video').length>1){
      const controls=document.createElement('span');controls.className='media-order';
      const up=document.createElement('button');up.type='button';up.className='quiet';up.textContent='上移';up.disabled=data.media.slice(0,i).filter(entry=>entry.type==='video').length===0;up.onclick=()=>moveVideo(i,-1);
      const down=document.createElement('button');down.type='button';down.className='quiet';down.textContent='下移';down.disabled=data.media.slice(i+1).filter(entry=>entry.type==='video').length===0;down.onclick=()=>moveVideo(i,1);
      controls.append(up,down);desc.append(controls);
    }
    f.append(wrapper,desc);list.append(f);
  });
  if(data.warnings?.length) msg(data.warnings.join(' '));
  updateMergeButton();
}
function mergeMessage(value='',error=false){
  const node=$('merge-status');node.hidden=!value;node.textContent=value;node.classList.toggle('error',error);
}
function mergeErrorText(error){
  if(error instanceof Error)return error.message||error.name;
  if(error&&typeof error.message==='string')return error.message;
  if(typeof error==='string')return error;
  try{const json=JSON.stringify(error);return json||String(error);}catch{return String(error);}
}
async function getFFmpeg(){
  if(ffmpegInstance)return ffmpegInstance;
  if(ffmpegLoading)return ffmpegLoading;
  ffmpegLoading=(async()=>{
    const [{FFmpeg},{fetchFile}]=await Promise.all([
      import('./vendor/ffmpeg/lib/index.js'),
      import('./vendor/ffmpeg/util/index.js')
    ]);
    const ffmpeg=new FFmpeg();
    const base=new URL('./vendor/ffmpeg/core/',document.baseURI).href.replace(/\/$/,'');
    await ffmpeg.load({
      coreURL:base+'/ffmpeg-core.js?v=esm-1',
      wasmURL:base+'/ffmpeg-core.wasm?v=esm-1',
      threads:1
    });
    const logs=[];
    ffmpeg.on('log',({message})=>{logs.push(message);if(logs.length>80)logs.shift();});
    ffmpegInstance={ffmpeg,fetchFile,logs};
    return ffmpegInstance;
  })();
  try{return await ffmpegLoading;}finally{ffmpegLoading=null;}
}
async function mergeVideos(){
  const items=videoItems();
  if(mergeRunning||items.length<2)return;
  mergedVideoBlob=null;mergedVideoName='';
  mergeRunning=true;updateMergeButton();mergeMessage('正在加载视频处理模块…');
  let phase='加载视频处理模块';
  let names=[];
  let normalizedNames=[];
  try{
    const {ffmpeg,fetchFile,logs}=await getFFmpeg();
    logs.length=0;
    for(const [index,item] of items.entries()){
      phase='读取第 '+(index+1)+' 个视频';
      mergeMessage('正在读取视频 '+(index+1)+' / '+items.length+'…');
      const name='input-'+index+'.mp4';
      await ffmpeg.writeFile(name,await fetchFile(item.url));
      names.push(name);
    }
    for(const [index,name] of names.entries()){
      phase='转换第 '+(index+1)+' 个视频';
      mergeMessage('正在转换兼容视频 '+(index+1)+' / '+names.length+'…');
      const normalized='normalized-'+index+'.mp4';
      const code=await ffmpeg.exec(['-threads','1','-i',name,'-vf','scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1','-an','-r','30','-c:v','libx264','-preset','veryfast','-crf','28','-pix_fmt','yuv420p','-movflags','+faststart','-y',normalized]);
      if(code!==0)throw Error('第 '+(index+1)+' 个视频无法转换：'+logs.slice(-3).join(' ').slice(-500));
      normalizedNames.push(normalized);
      logs.length=0;
    }
    phase='拼接统一格式的视频';
    await ffmpeg.writeFile('normalized.txt',new TextEncoder().encode(normalizedNames.map(name=>"file '"+name+"'").join('\n')));
    mergeMessage('正在合并并压缩为 MP4…');
    const code=await ffmpeg.exec(['-threads','1','-f','concat','-safe','0','-i','normalized.txt','-c','copy','-movflags','+faststart','-y','merged.mp4']);
    if(code!==0)throw Error('视频拼接失败：'+logs.slice(-3).join(' ').slice(-500));
    phase='准备下载文件';
    const output=await ffmpeg.readFile('merged.mp4');
    mergedVideoBlob=new Blob([output],{type:'video/mp4'});
    mergedVideoName='underoom-merged-'+new Date().toISOString().slice(0,10)+'.mp4';
    updateMergeButton();
    mergeMessage('合并完成，请点击“一键导出视频”下载 MP4。');
  }catch(error){
    const detail=error instanceof TypeError?'视频地址无法被浏览器读取，可能是跨域限制。':mergeErrorText(error);
    const logDetail=ffmpegInstance?.logs?.slice(-3).join(' ').slice(-500);
    console.error('视频合并失败',error,logDetail);
    mergeMessage('视频合并失败（'+phase+'）：'+(detail||'没有返回错误信息')+(logDetail?' · '+logDetail:''),true);
  }finally{
    if(ffmpegInstance){
      for(const name of [...names,...normalizedNames,'normalized.txt','merged.mp4']){try{await ffmpegInstance.ffmpeg.deleteFile(name);}catch{}}
    }
    mergeRunning=false;updateMergeButton();
  }
}
$('merge-videos').onclick=mergeVideos;
$('export-merged-video').onclick=()=>{
  if(!mergedVideoBlob)return;
  const url=URL.createObjectURL(mergedVideoBlob);
  const link=document.createElement('a');link.href=url;link.download=mergedVideoName||'underoom-merged.mp4';document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
};
const palette=['#c5db63','#e36742','#8685d6'];
function svg(n,color){
  return 'data:image/svg+xml;charset=UTF-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800"><rect width="800" height="800" fill="'+color+'"/><g fill="none" stroke="#1a1a18" stroke-width="2"><circle cx="400" cy="385" r="'+(180+n*35)+'"/><circle cx="400" cy="385" r="138"/><path d="M0 385h800M400 0v800"/></g><text x="45" y="730" font-size="56" font-family="monospace" fill="#1a1a18">FORM / 0'+n+'</text></svg>');
}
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

const BATCH_LIMIT=20;
let jobs=[], batchRunning=false, batchPaused=false, selectedJob=null;
const collected=new Map();
const dataKey=data=>data.platform+':'+data.id;
const resultJobs=()=>[
  ...jobs.filter(j=>j.example||j.state!=='success'),
  ...[...collected.values()].sort((a,b)=>String(b.data.extractedAt||'').localeCompare(String(a.data.extractedAt||'')))
];
function batchMessage(message='',error=false){
  const status=$('batch-status');status.textContent=message;status.hidden=!message;status.classList.toggle('error',error);
}
function saveCreator(){
  if(!selectedJob || current?.data!==selectedJob.data)return;
  const value=$('creator').value.trim();
  if((selectedJob.creator||'')===value)return;
  selectedJob.creator=value;
  if(!selectedJob.example)persistResults([selectedJob]);
}
$('creator').addEventListener('change',saveCreator);
const linkTags = [];
function batchPost(raw) {
  try { return parsePost(raw); }
  catch (error) {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/^(?:www\.)?threads\.(?:com|net)$/i.test(url.hostname) ||
        !/^\/share\/[A-Za-z0-9_-]{3,100}\/?$/.test(url.pathname)) throw error;
    const id = url.pathname.split('/')[2];
    return {platform:'Threads',id,kind:'share',url:'https://www.threads.com/share/'+id};
  }
}
const postKey = post => post.platform + ':' + (post.kind === 'share' ? 'share:' : '') + post.id;

function renderTags() {
  const list = $('batch-tags');
  list.replaceChildren(...linkTags.map(post => {
    const tag = document.createElement('li');
    tag.className = 'link-tag';
    const label = document.createElement('span');
    label.textContent = post.platform + ' · ' + post.id;
    label.title = post.url;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.disabled = batchRunning;
    remove.setAttribute('aria-label', '删除 ' + label.textContent);
    remove.onclick = () => {
      if (batchRunning) return;
      linkTags.splice(linkTags.indexOf(post), 1);
      renderTags();
      batchMessage(linkTags.length ? '共 '+linkTags.length+' 条链接。' : '');
      $('batch-links').focus();
    };
    tag.append(label, remove);
    return tag;
  }));
}

function addTags(text) {
  const urls = text.match(/https?:\/\/(?:(?!https?:\/\/)[^\s<>"',;，。；、！？【】（）])+/gi) || [];
  const seen = new Set(linkTags.map(postKey));
  let added = 0, recognized = 0, overflow = false;
  for (const raw of urls) {
    try {
      const post = batchPost(raw.replace(/[),.;!\]}]+$/g,''));
      recognized++;
      const key = postKey(post);
      if (seen.has(key)) continue;
      if (linkTags.length >= BATCH_LIMIT) { overflow = true; continue; }
      linkTags.push(post);
      seen.add(key);
      added++;
    } catch {}
  }
  if (!recognized && text.trim()) {
    batchMessage('没有识别到 Instagram、Threads 或 X 的帖子链接。', true);
    return false;
  }
  renderTags();
  if (recognized) batchMessage('已添加 '+added+' 条，共 '+linkTags.length+' 条。'+
    (overflow?'已达到 20 条上限，剩余链接请分批处理。':''),overflow);
  return true;
}

const batchInput = $('batch-links');
batchInput.addEventListener('paste', event => {
  if (batchRunning) return;
  const text = event.clipboardData.getData('text');
  if (!text) return;
  event.preventDefault();
  if (addTags([batchInput.value,text].filter(Boolean).join('\n'))) batchInput.value = '';
});
batchInput.addEventListener('keydown', event => {
  if (event.key === 'Enter' && batchInput.value.trim() && !event.isComposing) {
    event.preventDefault();
    if (addTags(batchInput.value)) batchInput.value = '';
  }
  if (event.key === 'Backspace' && !batchInput.value && linkTags.length && !batchRunning) {
    event.preventDefault();
    linkTags.pop();
    renderTags();
  }
});
batchInput.addEventListener('change', () => {
  if (batchInput.value.trim() && addTags(batchInput.value)) batchInput.value = '';
});

async function resolveBatchPost(post) {
  if (post.kind !== 'share') return post;
  if (isGitHubPages) throw Error('GitHub Pages 静态版无法解析 Threads 分享链接，请打开分享链接后复制原帖地址。');
  const response = await fetch('/threads-link',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({url:post.url}),signal:AbortSignal.timeout(18000)});
  if (!response.ok) throw Error('无法解析 Threads 分享链接，请在 Threads 打开后复制原帖地址。');
  const resolved = parsePost((await response.json()).url);
  if (resolved.platform !== 'Threads') throw Error('Threads 分享链接未指向公开帖子。');
  return resolved;
}
function rowLabel(job){
  if(job.data){
    return (job.data.author?'@'+job.data.author:job.data.platform)+(job.data.caption?' · '+job.data.caption.replace(/\s+/g,' ').slice(0,90):'');
  }
  return job.post?.url||job.raw;
}
function inspectJob(job){
  if(selectedJob===job&&!$('result').hidden){saveCreator();selectedJob=null;clear();paintJobs();return;}
  saveCreator();clear();selectedJob=job;render(job.data,Boolean(job.example));$('creator').value=job.creator||'';paintJobs();
  $('result').scrollIntoView({block:'start',behavior:'smooth'});
}
const labels={queued:'待提取',running:'提取中',success:'已提取',failed:'失败',invalid:'链接无效',duplicate:'已跳过'};
let bundleRunning=false;
function selectedResults(){return [...collected.values()].filter(job=>job.checked);}
function syncSelection(){
  const count=selectedResults().length, all=$('select-all');
  all.disabled=bundleRunning||!collected.size;
  all.checked=Boolean(count)&&count===collected.size;
  all.indeterminate=count>0&&count<collected.size;
  $('selection-count').textContent='已选 '+count+' / '+collected.size+' 条';
  const button=$('batch-bundle');
  button.disabled=bundleRunning||batchRunning||!count;
  button.textContent=bundleRunning?'正在生成…':count?'生成 UNDEROOM 导入包（'+count+'）':'生成 UNDEROOM 导入包';
  $('batch-delete').disabled=bundleRunning||batchRunning||!count;
  $('batch-delete').textContent=count?'删除所选（'+count+'）':'删除所选';
}
$('batch-delete').onclick=async()=>{
  const selected=selectedResults();
  if(batchRunning||bundleRunning||!selected.length)return;
  if(!confirm('确定删除选中的 '+selected.length+' 条提取结果？'))return;
  try{
    await historyTx(['results'],'readwrite',tx=>{
      const store=tx.objectStore('results');
      for(const job of selected)store.delete(dataKey(job.data));
    });
    for(const job of selected)collected.delete(dataKey(job.data));
    if(selected.includes(selectedJob)){selectedJob=null;clear();}
    paintJobs();
  }catch{historyNote('没能删除所选结果，请重试。',true);}
};
$('select-all').onchange=event=>{
  const checked=event.target.checked, changed=[];
  for(const job of collected.values())if(Boolean(job.checked)!==checked){job.checked=checked;changed.push(job);}
  if(changed.length)persistResults(changed);
  $('batch-list').querySelectorAll('input:not(:disabled)').forEach(box=>{box.checked=checked;});
  syncSelection();
};
function paintJobs(){
  const visible=resultJobs();
  $('batch-results').hidden=!visible.length;
  const list=$('batch-list'), oldScroll=list.scrollTop, fragment=document.createDocumentFragment();
  const n=visible.filter(j=>j.state==='success').length;
  syncSelection();
  $('batch-export').disabled=!n;
  $('batch-export').textContent=n?'导出全部 JSON（'+n+'）':'导出全部 JSON';
  $('batch-retry').hidden=batchRunning||!jobs.some(j=>j.state==='queued'||j.state==='failed');
  visible.forEach((job,i)=>{
    const row=document.createElement('li');row.className='batch-row';row.dataset.state=job.state;row.dataset.selected=String(selectedJob===job);
    const choice=document.createElement('label');choice.className='post-choice row-choice';
    const box=document.createElement('input');box.type='checkbox';
    box.disabled=bundleRunning||job.state!=='success'||Boolean(job.example);
    box.checked=Boolean(job.checked);box.setAttribute('aria-label','选择第 '+(i+1)+' 条：'+rowLabel(job));
    box.onchange=()=>{job.checked=box.checked;persistResults([job]);syncSelection();};
    choice.append(box);row.append(choice);
    const info=document.createElement('div');info.className='batch-info';
    const title=document.createElement('strong');title.className='batch-title';title.textContent=(i+1)+'. '+rowLabel(job);title.title=rowLabel(job);
    const note=document.createElement('span');note.className='batch-note';
    const resultNote=job.data?(job.data.media.length+' 个素材'+(job.data.warnings?.length?' · '+job.data.warnings.join(' '):'')):'';
    note.textContent=job.error||job.warnings?.join(' ')||resultNote||job.post?.platform||'';
    if(job.data){
      const videoCount=job.data.media.filter(item=>item.type==='video').length;
      if(videoCount>1){const videoNote=document.createElement('span');videoNote.className='batch-video-count';videoNote.textContent=' · '+videoCount+' 个视频';note.append(videoNote);}
    }
    note.title=note.textContent;
    info.append(title,note);
    const state=document.createElement('span');state.className='batch-state';state.textContent=job.example?'示例':labels[job.state];row.append(info,state);
    if(job.state==='success'){
      const show=document.createElement('button');show.type='button';const open=selectedJob===job&&!$('result').hidden;show.textContent=open?'关闭':'查看';show.setAttribute('aria-label',(open?'关闭':'查看')+'第 '+(i+1)+' 条');show.onclick=()=>inspectJob(job);row.append(show);
    }
    fragment.append(row);
  });
  list.replaceChildren(fragment);list.scrollTop=oldScroll;
}
function tally(){
  const ok=jobs.filter(j=>j.state==='success').length, fail=jobs.filter(j=>j.state==='failed').length;
  const skip=jobs.filter(j=>j.state==='duplicate'||j.state==='invalid').length, left=jobs.length-ok-fail-skip;
  return '成功 '+ok+' · 失败 '+fail+' · 跳过 '+skip+(left?' · 剩余 '+left:'');
}
function batchToken(){
  const pending=$('token').value.trim();
  if(!localConnected&&!token&&pending){token=pending;$('token').value='';updateState();}
  if(localConnected||token)return true;
  $('config').open=true;$('token').focus();
  batchMessage('请先填入 Apify API Token，再开始提取。',true);
  return false;
}
function setBatchBusy(value){
  batchRunning=value;
  $('batch-form').setAttribute('aria-busy',String(value));
  $('batch-links').readOnly=value;
  renderTags();
  for(const id of ['batch-start','batch-sample','connect','disconnect'])$(id).disabled=value;
  $('batch-stop').hidden=!value;$('batch-stop').disabled=false;$('batch-stop').textContent='暂停后续';
}
async function runJobs(retry=false){
  if(batchRunning || !batchToken())return;
  batchPaused=false;setBatchBusy(true);let authorization=false;
  try{
    if(retry) for(const job of jobs) if(job.state==='failed'){job.state='queued';job.error='';}
    paintJobs();
    for(let i=0;i<jobs.length;i++){
      const job=jobs[i];if(job.state!=='queued')continue;
      if(batchPaused || (!localConnected&&!token))break;
      job.state='running';paintJobs();batchMessage('正在提取第 '+(i+1)+' / '+jobs.length+' 条。'+tally());
      try {
        const target = await resolveBatchPost(job.post);
        if (jobs.some(other => other !== job && other.state === 'success' &&
            other.data?.platform === target.platform && other.data?.id === target.id)) {
          job.state='duplicate';job.error='同一帖子只提取一次。';
        } else {
          job.data=await extract(target);job.state='success';job.error='';
          const key=dataKey(job.data), previous=collected.get(key);
          job.checked=Boolean(previous?.checked);job.creator=previous?.creator||'';
          if(selectedJob===previous){selectedJob=null;clear();}
          collected.set(key,job);persistResults([job]);
        }
      }
      catch(err){
        job.state='failed';
        job.error=err.name==='TimeoutError'?'提取超时。重试前可先查看 Apify 运行记录。':err instanceof TypeError?'网络请求失败。':err.message;
        if(!localConnected&&!token){authorization=true;break;}
        if(/额度或频率受限/.test(job.error)){batchPaused=true;break;}
      }
      paintJobs();
    }
  }finally{
    setBatchBusy(false);paintJobs();
    const prefix=authorization?'授权失败，后续未运行。检查 Token 后可继续。':batchPaused?'已暂停。':'本轮结束。';
    batchMessage(prefix+tally(),authorization);
  }
}
$('batch-form').addEventListener('submit',e=>{
  e.preventDefault();if(batchRunning)return;
  if(batchInput.value.trim()) {
    if(!addTags(batchInput.value))return;
    batchInput.value='';
  }
  if(!linkTags.length){batchMessage('请先粘贴帖子链接。',true);batchInput.focus();return;}
  if(!batchToken())return;
  saveCreator();clear();selectedJob=null;
  jobs=linkTags.map(post=>({raw:post.url,post,state:'queued'}));
  beginHistory('batch',linkTags.map(post=>post.url));linkTags.length=0;
  return runJobs();
});
$('batch-retry').onclick=()=>runJobs(true);
$('batch-stop').onclick=()=>{batchPaused=true;$('batch-stop').disabled=true;$('batch-stop').textContent='等待当前条完成';batchMessage('当前这条会提取完，后面的先不启动。');};
$('batch-sample').onclick=()=>{
  if(batchRunning)return;
  saveCreator();clear();selectedJob=null;
  jobs=[
    {state:'success',example:true,data:{platform:'Instagram',id:'DEMO-IG',author:'underoom.sample',caption:'FORM STUDIES / 01–02\n这是一条示例轮播帖。',media:palette.slice(0,2).map((color,i)=>({type:'image',url:svg(i+1,color)}))}},
    {state:'success',example:true,data:{platform:'Threads',id:'DEMO-THREADS',author:'underoom.sample',caption:'这是一条纯文字示例帖。',media:[]}},
    {state:'success',example:true,data:{platform:'X',id:'DEMO-X',author:'underoom.sample',caption:'这是一条 X 图片帖示例。',media:[{type:'image',url:svg(3,palette[2])}]}}
  ];
  paintJobs();batchMessage('这是三条示例，没有调用 Apify。');
};
$('batch-export').onclick=()=>{
  saveCreator();
  const posts=resultJobs().filter(j=>j.state==='success').map(j=>({
    ...j.data,...(j.example?{media:j.data.media.map(m=>({type:m.type,demo:true}))}:{}),
    originalCreator:j.creator||null,isDemo:Boolean(j.example)
  }));
  if(!posts.length)return;
  const batch={exportedAt:new Date().toISOString(),posts,skipped:jobs.filter(j=>j.state!=='success').map(j=>({input:j.post?.url||j.raw,status:j.state,reason:j.error||null}))};
  const uri=URL.createObjectURL(new Blob([JSON.stringify(batch,null,2)+'\n'],{type:'application/json'}));
  const a=document.createElement('a');a.href=uri;a.download='underoom-batch-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(uri),2000);
};


const supportedFiles={
  'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif',
  'video/mp4':'mp4','video/webm':'webm'
};
const crcTable=Uint32Array.from({length:256},(_,value)=>{
  for(let i=0;i<8;i++)value=(value>>>1)^((value&1)?0xedb88320:0);
  return value>>>0;
});

function storedZip(files){
  const encoder=new TextEncoder(), local=[], central=[];
  let offset=0, centralSize=0;
  for(const {name,bytes} of files){
    const path=encoder.encode(name);
    let crc=0xffffffff;
    for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255];
    crc=(crc^0xffffffff)>>>0;
    const head=new Uint8Array(30+path.length), h=new DataView(head.buffer);
    h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);
    h.setUint32(14,crc,true);h.setUint32(18,bytes.length,true);h.setUint32(22,bytes.length,true);
    h.setUint16(26,path.length,true);head.set(path,30);
    const entry=new Uint8Array(46+path.length), c=new DataView(entry.buffer);
    c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);
    c.setUint32(16,crc,true);c.setUint32(20,bytes.length,true);c.setUint32(24,bytes.length,true);
    c.setUint16(28,path.length,true);c.setUint32(42,offset,true);entry.set(path,46);
    local.push(head,bytes); central.push(entry);
    offset+=head.length+bytes.length; centralSize+=entry.length;
  }
  const end=new Uint8Array(22), e=new DataView(end.buffer);
  e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);
  e.setUint32(12,centralSize,true);e.setUint32(16,offset,true);
  return new Blob([...local,...central,end],{type:'application/zip'});
}

$('batch-bundle').onclick=()=>{
  saveCreator();
  return exportBundle(selectedResults().map(job=>({...job})),bundleMessage);
};
function setBundleBusy(value){
  bundleRunning=value;
  paintJobs();
}
function bundleMessage(message='',error=false){
  const node=$('bundle-status');
  node.hidden=!message;node.textContent=message;node.classList.toggle('error',error);
}
async function fetchBundleAsset(asset){
  if(isGitHubPages){
    return fetch(asset.url,{mode:'cors',credentials:'omit',signal:AbortSignal.timeout(90000)});
  }
  return fetch('/media-download',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({url:asset.url}),signal:AbortSignal.timeout(90000)});
}
async function exportBundle(successful,report){
  if(bundleRunning || batchRunning || !successful.length)return;
  setBundleBusy(true);report('正在生成导入包…');
  const posts=[],files=[],failed=[];
  let size=0;
  try{
    for(const [index,job] of successful.entries()){
      const post=job.data, media=[], staged=[];
      let postSize=0;
      try{
        if(post.media.length>60)throw Error('单帖素材数量超过限制');
        for(const [slide,asset] of post.media.entries()){
          report('正在下载 '+(index+1)+' / '+successful.length+' 条 · 素材 '+(slide+1)+' / '+post.media.length);
          const response=await fetchBundleAsset(asset);
          if(!response.ok)throw Error('第 '+(slide+1)+' 项素材下载失败');
          const type=(response.headers.get('content-type')||'').split(';')[0].toLowerCase();
          const ext=supportedFiles[type]||(asset.type==='video'?'mp4':'jpg');
          if(!ext)throw Error('素材格式不支持');
          const bytes=new Uint8Array(await response.arrayBuffer());
          postSize+=bytes.length;
          if(!bytes.length || postSize>200*1024**2 || size+postSize>780*1024**2)throw Error('素材超过导入包容量限制');
          const name='media/'+(index+1)+'-'+(slide+1)+'.'+ext;
          staged.push({name,bytes});media.push(name);
        }
        if(!media.length&&!post.caption?.trim())throw Error('没有可收录的内容');
        if(post.warnings?.some(w=>w.includes('轮播可能不完整')))throw Error('轮播可能不完整，请先核对或重新提取');
        posts.push({url:post.sourceUrl,description:post.caption||'',byline:post.author||'',
          creator:job.creator||'',published_at:post.publishedAt||'',media});
        files.push(...staged);size+=postSize;
      }catch(error){failed.push((post.sourceUrl||post.id)+' '+(isGitHubPages&&error instanceof TypeError?'媒体服务器拒绝跨域下载':error.message));}
    }
    if(!posts.length){report('没有可导出的帖子。'+failed.join('；'),true);return;}
    files.unshift({name:'manifest.json',bytes:new TextEncoder().encode(JSON.stringify({version:1,posts}))});
    const blob=storedZip(files);
    const name='underoom-import-'+new Date().toISOString().slice(0,10)+'.zip';
    downloadBundle(blob,name);
    beginHistory('export',posts.map(post=>post.url),{blob,name});
    report('已导出 '+posts.length+' 条。'+(failed.length?' 跳过 '+failed.length+' 条。'+failed.join('；'):' 可在后台上传到待筛。'),Boolean(failed.length));
  }catch(error){
    report('生成导入包失败，请重试。',true);
  }finally{
    setBundleBusy(false);
  }
}

const HISTORY_LIMIT = 5;
let historyDbPromise;
function historyDb(){
  if(!historyDbPromise){
    historyDbPromise=new Promise((resolve,reject)=>{
      const request=indexedDB.open('underoom-post-import-history',2);
      request.onupgradeneeded=event=>{
        if(event.oldVersion<1){
          request.result.createObjectStore('entries',{keyPath:'id'});
          request.result.createObjectStore('packages');
        }
        if(event.oldVersion<2)request.result.createObjectStore('results',{keyPath:'key'});
      };
      request.onblocked=()=>reject(Error('请关闭旧版提取工具的标签页'));
      request.onsuccess=()=>{
        const db=request.result;
        db.onversionchange=()=>{db.close();historyDbPromise=null;};
        resolve(db);
      };
      request.onerror=()=>reject(request.error);
    }).catch(error=>{historyDbPromise=null;throw error;});
  }
  return historyDbPromise;
}
async function historyTx(names,mode,work){
  const db=await historyDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(names,mode);
    let request;
    tx.oncomplete=()=>resolve(request?.result);
    tx.onabort=()=>reject(tx.error||Error('历史记录操作未完成'));
    try{request=work(tx);}catch(error){tx.abort();reject(error);}
  });
}
function historyNote(text='',error=false){
  const node=$('history-status');
  node.hidden=!text;node.textContent=text;node.classList.toggle('error',error);
  if(error)$('history').open=true;
}
function sortHistory(a,b){return b.createdAt-a.createdAt || b.id.localeCompare(a.id);}
function beginHistory(mode,links,bundle){
  const id=crypto.randomUUID(), entry={id,mode,links,createdAt:Date.now()};
  historyTx(['entries','packages'],'readwrite',tx=>{
    const entries=tx.objectStore('entries'), packages=tx.objectStore('packages');
    if(bundle){
      entry.packageName=bundle.name;entry.packageSize=bundle.blob.size;
      packages.put(bundle.blob,id);
    }
    entries.put(entry);
    const read=entries.getAll();
    read.onsuccess=()=>{
      const sameKind=read.result.filter(row=>(row.mode==='export')===(mode==='export'));
      for(const old of sameKind.sort(sortHistory).slice(HISTORY_LIMIT)){
        entries.delete(old.id);packages.delete(old.id);
      }
    };
  }).then(renderHistory).catch(()=>historyNote(bundle?'导入包已下载，但没能保存到浏览器历史。请保留已下载的 ZIP。':'无法保存本次历史，请检查浏览器是否允许网站存储。',true));
}
function persistResults(changed){
  const items=changed.map(job=>({key:dataKey(job.data),data:job.data,creator:job.creator||'',checked:Boolean(job.checked)}));
  historyTx(['results'],'readwrite',tx=>{
    const store=tx.objectStore('results');
    items.forEach(item=>store.put(item));
  }).catch(()=>historyNote('无法保存提取结果或勾选状态；刷新后可能丢失。',true));
}
async function restoreResults(){
  const rows=await historyTx(['results'],'readonly',tx=>tx.objectStore('results').getAll());
  for(const {key,...job} of rows.sort((a,b)=>String(a.data.extractedAt).localeCompare(String(b.data.extractedAt)))){
    if(!collected.has(key))collected.set(key,{...job,state:'success'});
  }
  paintJobs();
}
function downloadBundle(blob,name){
  const uri=URL.createObjectURL(blob), a=document.createElement('a');
  a.href=uri;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(uri),60000);
}
function historyElement(tag,text,cls){
  const element=document.createElement(tag);
  if(text)element.textContent=text;
  if(cls)element.className=cls;
  return element;
}
async function renderHistory(){
  const rows=await historyTx(['entries'],'readonly',tx=>tx.objectStore('entries').getAll());
  const extracts=rows.filter(row=>row.mode!=='export').sort(sortHistory);
  const exports=rows.filter(row=>row.mode==='export').sort(sortHistory);
  $('history-count').textContent=extracts.length?'· '+extracts.length+' 条':'';
  $('history-empty').hidden=Boolean(extracts.length);
  $('package-history').hidden=!exports.length;
  const renderEntry=entry=>{
    const row=historyElement('li',null,'history-entry');
    const bar=historyElement('div',null,'bar');
    const heading=historyElement('div');
    const date=historyElement('time',dateLabel(entry.createdAt));
    date.dateTime=new Date(entry.createdAt).toISOString();
    const packageText=entry.packageName?'导入包已保存 · '+formatPackageSize(entry.packageSize):'';
    heading.append(historyElement('strong',(entry.mode==='export'?'UNDEROOM 导入包':'提取记录')+' · '+entry.links.length+' 个链接'),
      historyElement('div',null,'history-time'),historyElement('div',packageText,'history-package'));
    heading.children[1].append(date);
    const actions=historyElement('div',null,'actions');
    if(entry.packageName){
      const download=historyElement('button','重新下载 ZIP');download.type='button';
      download.onclick=async()=>{
        try{
          const blob=await historyTx(['packages'],'readonly',tx=>tx.objectStore('packages').get(entry.id));
          if(!blob){historyNote('这份导入包已不在当前浏览器中。',true);await renderHistory();return;}
          historyNote();downloadBundle(blob,entry.packageName);
        }catch{historyNote('没能读取导入包，请重试。',true);}
      };
      actions.append(download);
    }
    const remove=historyElement('button','删除', 'quiet');remove.type='button';
    remove.setAttribute('aria-label','删除 '+date.textContent+' 的历史');
    remove.onclick=async()=>{
      try{
        await historyTx(['entries','packages'],'readwrite',tx=>{
          tx.objectStore('entries').delete(entry.id);tx.objectStore('packages').delete(entry.id);
        });
        historyNote();await renderHistory();$('history').querySelector('summary').focus();
      }catch{historyNote('没能删除这条历史，请重试。',true);}
    };
    actions.append(remove);bar.append(heading,actions);
    const links=historyElement('ul',null,'history-links');
    for(const url of entry.links){
      const item=historyElement('li');
      try{
        const link=historyElement('a',url);link.href=batchPost(url).url;
        link.target='_blank';link.rel='noopener noreferrer';item.append(link);
      }catch{item.textContent=url;}
      links.append(item);
    }
    row.append(bar,links);
    return row;
  };
  $('history-list').replaceChildren(...extracts.map(renderEntry));
  $('package-list').replaceChildren(...exports.map(renderEntry));
}
function formatPackageSize(bytes){
  return bytes>=1024**2?(bytes/1024**2).toFixed(1)+' MB':Math.max(1,Math.round(bytes/1024))+' KB';
}
restoreResults().catch(()=>historyNote('无法载入之前的提取结果，请检查浏览器存储。',true));
renderHistory().catch(()=>historyNote('无法读取历史。请检查浏览器是否允许网站存储。',true));
$('history').addEventListener('toggle',()=>{
  if($('history').open)renderHistory().catch(()=>{});
});
