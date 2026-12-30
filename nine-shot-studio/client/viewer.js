const $ = selector => document.querySelector(selector);
const canvas = $('#canvas');
const viewport = $('#viewport');
const dialog = $('#details');
const mobile = matchMedia('(max-width:740px)');
const { names, shots, types, links, layout } = workflow;
const pad = index => String(index + 1).padStart(2,'0');
const iconPath = {
  lock:'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 15v2',
  plus:'M5 12h14M12 5v14', minus:'M5 12h14',
  fit:'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5',
  star:'M12 2 15 8.3 22 9.3 17 14.2 18.2 21 12 17.8 5.8 21 7 14.2 2 9.3 9 8.3Z',
  link:'M10 13a5 5 0 0 0 7.5.7l3-3a5 5 0 0 0-7-7l-1.7 1.7 M14 11a5 5 0 0 0-7.5-.7l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  close:'M5 5l14 14M19 5L5 19',
  play:'M6 4v16l13-8Z',
  grid:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  image:'M3 3h18v18H3ZM3 17l5-5 4 4 4-6 5 5M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  video:'M3 5h13v14H3ZM16 10l5-3v10l-5-3',
  text:'M4 3h11l5 5v13H4ZM14 3v6h6M8 12h8M8 16h6',
  layers:'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  spark:'M4 4h8M4 4v16h16v-8M4 17l5-6 4 4 2-2 5 5M18 1l1.3 3.7L23 6l-3.7 1.3L18 11l-1.3-3.7L13 6l3.7-1.3Z'
};
const icon = name => `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="${name==='play'?'currentColor':'none'}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${iconPath[name]}"/></svg>`;
document.querySelectorAll('[data-icon]').forEach(button=>button.insertAdjacentHTML('afterbegin',icon(button.dataset.icon)));
const escapeText = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const ref = i => `<img src="ref-${i}.webp" alt="${names[i]}">`;
const still = i => `<img src="shot-${i}.webp" alt="${escapeText(shots[i].title)}">`;
const info = (title,value) => `<h3>${title}</h3><p>${escapeText(value)}</p>`;
const heading = (symbol,title) => `<span class="heading">${icon(symbol)}${title}</span>`;
const film = '<div class="sample-player"><video playsinline controls preload="metadata" poster="shot-1.webp" src="scandihome.mp4"></video></div>';
const intro = '背包塞不下';
const concept = '从外套滑出背包，到手压排气、扣合卷口，再将压缩袋装回主仓。';
const spec = workflow.platform+' · '+workflow.ratio+' · '+workflow.duration+' 秒';
const timing = (i,seconds=workflow.duration) => {
  const boundary=n=>Math.round(n*seconds*10/9)/10;
  return boundary(i)+'–'+boundary(i+1)+' 秒';
};
const category = id=>id.startsWith('photo-')?'photo':'video';
let mode='video', focusId='', scale=1, offsetX=0, offsetY=0;
let bounds;
const nodes = new Map();
function add(id,x,y,width,height,kind,label,html) {
  const element=document.createElement('button');
  element.className='node '+kind;
  element.setAttribute('aria-label',label);
  element.dataset.id=id;
  element.innerHTML=html;
  element.style.width=width+'px';
  if(height) element.style.height=height+'px';
  element.addEventListener('click',()=>show(id));
  element.addEventListener('pointerenter',()=>highlight(id));
  element.addEventListener('pointerleave',()=>highlight(''));
  element.addEventListener('focus',()=>reveal(id));
  nodes.set(id,{element,x,y,width,height});
  canvas.append(element);
}
function createNodes() {
  names.forEach((name,i)=>add('source-'+i,0,115+i*100,194,80,'source start',name,ref(i)+
    `<span><strong>${name}</strong><small>${i===0?'原始产品图':'参考图 '+pad(i-1)}</small></span>`));
  add('story-input',275,0,203,0,'','视频素材',
    heading('layers','视频素材')+'<span class="card"><img class="featured" src="ref-0.webp" alt="压缩收纳袋"><span class="thumbs">'+
    names.slice(1).map((_,i)=>ref(i+1)).join('')+'</span><span class="meta">1 张主体 · 6 张参考</span></span>');
  add('director',536,0,237,0,'','脚本文本与策划',
    heading('text','脚本文本')+`<span class="card"><strong>${intro}</strong><span class="meta">${spec}</span><span class="note">${concept}</span><span class="tag">GPT-6.3 ASTRA</span></span>`);
  add('film-story',1455,0,256,0,'movie end','播放九镜成片',
    heading('video','九镜成片<span>已完成</span>')+`<span class="poster">${still(1)}<i>${icon('play')}</i></span><span class="meta">Muse Video 2.0 <span>${workflow.duration} 秒</span></span>`);
  add('photo-input',0,0,215,0,'start end','图片素材',
    heading('layers','图片素材')+`<span class="card"><span class="thumbs">${workflow.photoStaged.map(ref).join('')}</span><span class="meta">7 张待连接</span></span>`);
  add('photo-summary',300,0,220,0,'start','全局文字与版式',
    heading('text','全局文字与版式')+`<span class="card"><strong>山地熊</strong><span class="meta">${workflow.platform} · ${workflow.photoRatio}</span><span class="note">待填写排版要求</span></span>`);
  add('photo-plan',593,0,225,0,'','套图总策划',
    heading('grid','套图总策划')+'<span class="card"><strong>九图摄影</strong><span class="note">待生成套图脚本</span></span>');
  for(const type of ['story','photo']) {
    const isVideo=type==='story';
    shots.forEach((shot,i)=>{
      const y=5+i*100;
      const title=isVideo?shot.title:types[i][0];
      const meta=isVideo?timing(i):'待细化';
      const suffix='-'+(i+1);
      add(type+'-detail'+suffix,888,y,232,76,'shot',pad(i)+' '+title+' · 查看脚本',
        `<b>${pad(i)}</b><span><strong>${escapeText(title)}</strong><small>${meta}</small></span>`);
      add(type+'-render'+suffix,1161,y+7,115,62,'render','第 '+(i+1)+' 张生图提示词',icon('spark')+'生图');
      add(type+'-result'+suffix,1316,y-5,86,86,'frame'+(isVideo?'':' pending end'),'第 '+(i+1)+' 张预览',isVideo?still(i):'待出图');
    });
  }
}
// The moving light follows the very same path as the cable, even while dragging.
function connectPath(svg,i){
  const makeSvg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
  const group=makeSvg('g'),path=makeSvg('path'),light=makeSvg('g');
  path.id=svg.id+'-'+i;
  light.setAttribute('class','wire-particle');
  for(const r of [6,2.7]){
    const circle=makeSvg('circle');
    circle.setAttribute('r',r);
    light.append(circle);
  }
  const motion=makeSvg('animateMotion'),ref=makeSvg('mpath');
  ref.setAttribute('href','#'+path.id);
  motion.setAttribute('dur',2.4+(i%5)*.24+'s');
  motion.setAttribute('begin',-(i*1.67%3)+'s');
  motion.setAttribute('repeatCount','indefinite');
  motion.append(ref);
  light.append(motion);
  group.append(path,light);
  svg.append(group);
  return path;
}
const paths=links.map(([source,target],i)=>{
  const path=connectPath($('#wires'),i);
  return {source,target,path};
});
function positionNodes(){
  const visible=[];
  for(const [id,n] of nodes){
    const original=mode==='overview';
    n.element.hidden=!original && category(id)!==mode;
    if(n.element.hidden)continue;
    n.h=n.height||n.element.offsetHeight;
    n.left=original?layout[id].x:n.x;
    n.top=original?layout[id].y:n.height?n.y:443-n.h/2;
    n.element.style.left=n.left+'px';
    n.element.style.top=n.top+'px';
    visible.push(n);
  }
  for(const {source,target,path} of paths){
    const a=nodes.get(source),b=nodes.get(target);
    path.parentElement.style.display=a.element.hidden||b.element.hidden?'none':'';
    if(a.element.hidden||b.element.hidden)continue;
    const x=a.left+a.width, y=a.top+a.h/2, tx=b.left, ty=b.top+b.h/2;
    const bend=Math.max((tx-x)*.53,24);
    path.setAttribute('d',`M${x} ${y}C${x+bend} ${y} ${tx-bend} ${ty} ${tx} ${ty}`);
  }
  bounds={
    left:Math.min(...visible.map(n=>n.left)),top:Math.min(...visible.map(n=>n.top)),
    right:Math.max(...visible.map(n=>n.left+n.width)),bottom:Math.max(...visible.map(n=>n.top+n.h))
  };
}
function highlight(id) {
  const related=new Set(id?[id]:[]);
  for(const edge of paths){
    const matched=id===edge.source||id===edge.target;
    edge.path.classList.toggle('active',matched);
    if(matched){related.add(edge.source);related.add(edge.target)}
  }
  for(const [key,n] of nodes)n.element.classList.toggle('active',related.has(key));
}
function transform(){
  canvas.style.transform=`translate(${offsetX}px,${offsetY}px) scale(${scale})`;
  $('#percent').textContent=Math.round(scale*100)+'%';
  viewport.style.backgroundPosition=offsetX+'px '+offsetY+'px';
}
function fit(){
  const width=viewport.clientWidth,height=viewport.clientHeight;
  const padding=mobile.matches?18:38;
  const headspace=mode==='overview'&&!mobile.matches?76:25;
  scale=Math.min((width-padding*2)/(bounds.right-bounds.left),(height-headspace-42)/(bounds.bottom-bounds.top),1.35);
  offsetX=(width-scale*(bounds.right+bounds.left))/2;
  offsetY=(height+headspace-32-scale*(bounds.bottom+bounds.top))/2;
  transform();
}
function zoom(factor,x=viewport.clientWidth/2,y=viewport.clientHeight/2){
  const next=Math.max(.025,Math.min(scale*factor,2.3));
  offsetX=x-(x-offsetX)*next/scale;
  offsetY=y-(y-offsetY)*next/scale;
  scale=next;
  transform();
}
function reveal(id){
  const n=nodes.get(id);
  if(!n.element.matches(':focus-visible'))return;
  const left=offsetX+n.left*scale, top=offsetY+n.top*scale;
  if(left<0||top<0||left+n.width*scale>viewport.clientWidth||top+n.h*scale>viewport.clientHeight){
    offsetX=viewport.clientWidth/2-(n.left+n.width/2)*scale;
    offsetY=viewport.clientHeight/2-(n.top+n.h/2)*scale;
    transform();
  }
}
$('#in').onclick=()=>zoom(1.25);
$('#out').onclick=()=>zoom(.8);
$('#fit').onclick=$('#percent').onclick=fit;
viewport.onwheel=e=>{
  e.preventDefault();
  const rect=viewport.getBoundingClientRect();
  zoom(Math.exp(-e.deltaY*.0018),e.clientX-rect.left,e.clientY-rect.top);
};
const pointers=new Map();
let moved=false;
function measure(){
  const [a,b]=[...pointers.values()];
  if(!b)return {...a,gap:0};
  return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,gap:Math.hypot(a.x-b.x,a.y-b.y)};
}
viewport.onpointerdown=e=>{
  if(e.button!==0)return;
  if(!pointers.size)moved=false;
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  e.target.setPointerCapture(e.pointerId);
};
viewport.onpointermove=e=>{
  if(!pointers.has(e.pointerId))return;
  const before=measure();
  const previous=pointers.get(e.pointerId);
  if(!moved&&pointers.size===1&&Math.hypot(e.clientX-previous.x,e.clientY-previous.y)<5)return;
  moved=true;
  viewport.classList.add('moving');
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  const after=measure();
  offsetX+=after.x-before.x;
  offsetY+=after.y-before.y;
  if(before.gap&&after.gap){
    const rect=viewport.getBoundingClientRect();
    zoom(after.gap/before.gap,after.x-rect.left,after.y-rect.top);
  }else transform();
};
viewport.onpointercancel=viewport.onpointerup=e=>{
  pointers.delete(e.pointerId);
  if(!pointers.size)viewport.classList.remove('moving');
};
viewport.addEventListener('click',e=>{if(moved&&e.detail)e.stopPropagation()},true);

function groupOf(id){
  if(id.startsWith('source-'))return names.map((_,i)=>'source-'+i);
  if(/^(story|photo)-(detail|render|result)-/.test(id))return shots.map((_,i)=>id.replace(/\d+$/,i+1));
  return [];
}
function show(id){
  $('#mobile video')?.pause();
  focusId=id;
  const group=groupOf(id), idx=group.indexOf(id);
  let title,html;
  const imageWorkflow=category(id)==='photo';
  if(id==='film-story'){
    title='九镜成片 · '+workflow.duration+' 秒';
    html=film;
  }else if(id.startsWith('source-')){
    title=names[idx];
    html=ref(idx);
  }else if(id==='story-input'||id==='photo-input'){
    title=imageWorkflow?'图片素材 · 待连接':'视频素材 · 7 张';
    const order=imageWorkflow?workflow.photoStaged:names.map((_,i)=>i);
    html='<div class="gallery">'+order.map(i=>`<button data-show="source-${i}">${ref(i)}${names[i]}</button>`).join('')+'</div>';
  }else if(id==='director'){
    title='脚本文本 · GPT-6.3 ASTRA';
    html='<article>'+info(intro,concept)+info('成片设定',spec+' · '+workflow.style)+info('场景与人物',workflow.continuity.join('\n\n'))+
      info('九镜脚本',shots.map((s,i)=>pad(i)+'  '+s.title+'\n'+s.action).join('\n\n'))+'</article>';
  }else if(imageWorkflow){
    title=idx>=0?pad(idx)+' · '+types[idx][0]:id==='photo-summary'?'全局文字与版式':'套图总策划';
    html='<article>'+info('九图摄影 · 草稿',idx>=0?'预设拍法 · '+types[idx][1]:'模板包含九种拍法，图片素材待连接。')+
      info('图片规格',workflow.platform+' · '+workflow.photoRatio)+info('进度','0 / 9 张 · 待出图')+'</article>';
  }else{
    const shot=shots[idx];
    title=pad(idx)+' · '+shot.title+'　'+timing(idx);
    const prompt=info('生图提示词',shot.art)+info('避错要求',shot.negative);
    const description=info('画面动作',shot.action)+info('构图与景别',shot.framing)+info('产品细节',shot.product);
    const content=id.includes('-render-')?prompt:description;
    const fullPrompt=mobile.matches&&!id.includes('-render-')?prompt:'';
    html=`<div class="preview">${still(idx)}<article>${content}${info('运镜与声音',shot.motion)}${fullPrompt}${info('图片模型',workflow.model)}</article></div>`;
  }
  $('#heading').textContent=title;
  $('#body').innerHTML=html;
  dialog.classList.toggle('film',id==='film-story');
  $('.steps').hidden=idx<0;
  $('#counter').textContent=idx<0?'':(idx+1)+' / '+group.length;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  if(id==='film-story')$('#body video').play().catch(()=>{});
}
function step(delta){
  const list=groupOf(focusId);
  if(list.length)show(list[(list.indexOf(focusId)+delta+list.length)%list.length]);
}
$('#prev').onclick=()=>step(-1);
$('#next').onclick=()=>step(1);
$('#play').onclick=()=>show('film-story');
$('#close').onclick=()=>dialog.close();
dialog.onclose=()=>{$('#body').replaceChildren();highlight('')};
dialog.onkeydown=e=>{
  if(e.key==='ArrowLeft')step(-1);
  if(e.key==='ArrowRight')step(1);
};
dialog.onclick=e=>{
  if(e.target!==dialog)return;
  const r=dialog.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
};
document.addEventListener('click',e=>{
  const target=e.target.closest('[data-show]');
  if(target)show(target.dataset.show);
});
function mobileView(){
  const video=mode==='video';
  const source=video?'story-input':'photo-input';
  const title=video?'视频素材 · 1 张主体，6 张参考':'图片素材 · 7 张待连接';
  const cards=shots.map((s,i)=>`<button class="row" data-show="${video?'story':'photo'}-detail-${i+1}"><b>${pad(i)}</b>${video?still(i):''}<span>${escapeText(video?s.title:types[i][0])}<small>${video?timing(i):'待出图'}</small></span></button>`).join('');
  $('#mobile').innerHTML=`<button class="mini" data-show="${source}"><strong>${title}</strong><span class="mobile-refs">${names.map((_,i)=>ref(i)).join('')}</span></button>
    <button class="mini" data-show="${video?'director':'photo-plan'}"><strong>${video?'脚本文本 · '+intro:'套图总策划 · 草稿'}</strong><p>${video?concept:'全局文字与版式待填写'}</p></button>
    <h3>${video?'九镜分镜 · '+spec:'九图摄影 · '+workflow.photoRatio}</h3>${cards}${video?'<h3>九镜成片 · Muse Video 2.0</h3>'+film:''}`;
}
function view(next){
  if(!nodes.size)createNodes();
  mode=next;
  document.body.classList.toggle('all',mode==='overview');
  document.querySelectorAll('nav button').forEach(el=>el.setAttribute('aria-pressed',el.dataset.mode===mode));
  $('#status').textContent=mode==='photo'?'图片流程 · 草稿 · 0 / 9 张':'九镜广告 · 已完成 9 / 9 镜';
  $('#status').classList.toggle('draft',mode==='photo');
  $('#meta').textContent=mode==='photo'?'山地熊 · '+workflow.photoRatio:spec+' · 720p';
  $('#mobile').replaceChildren();
  if(mobile.matches&&mode!=='overview')mobileView();
  else {positionNodes();fit()}
}
document.querySelectorAll('nav button').forEach(el=>el.onclick=()=>view(el.dataset.mode));
$('#share').onclick=async()=>{
  const link=location.origin+'/studio'+($('#layout').getAttribute('aria-pressed')==='true'?'?view=canvas':'');
  try{
    await navigator.clipboard.writeText(link);
    $('#toast').textContent='工作台链接已复制，不含个人草稿';
    $('#toast').hidden=false;
    setTimeout(()=>$('#toast').hidden=true,2000);
  }catch{window.prompt('复制工作台链接',link)}
};
mobile.addEventListener('change',()=>{if(!$('#example').hidden)view(mode)});
new ResizeObserver(()=>{if(bounds&&viewport.clientWidth)fit()}).observe(viewport);
