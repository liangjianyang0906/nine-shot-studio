import { MAX_IMAGES } from './jobs.js';
const q = selector => document.querySelector(selector);
const pad = i => String(i+1).padStart(2,'0');
const clamp = (lo,x,hi) => Math.max(lo,Math.min(x,hi));
const make = (tag,cls,txt='') => {
  const el=document.createElement(tag);
  el.className=cls;
  el.textContent=txt;
  return el;
};
const symbol = name => {
  const el=make('span','flow-symbol');
  el.innerHTML=icon(name);
  return el;
};

// The graph and the large image use the same pointer and zoom math.
// A drag keeps the node under the pointer even on a scaled canvas.
function viewport(surface,layer,measure,onChange,draggable) {
  let x=0,y=0,z=1,auto=true,drag,shifted=false;
  const pointers=new Map();
  function paint(){
    layer.style.transform='translate('+x+'px,'+y+'px) scale('+z+')';
    onChange(z,x,y);
  }
  function center(rect=measure(),fit=true) {
    if(!rect||!surface.clientWidth||!rect.w||!rect.h)return;
    const gap=draggable ? 38 : 16;
    z=Math.min(rect.max||1,(surface.clientWidth-gap)/rect.w,(surface.clientHeight-gap)/rect.h);
    z=Math.max(.025,z);
    x=(surface.clientWidth-rect.w*z)/2-rect.x*z;
    y=(surface.clientHeight-rect.h*z)/2-rect.y*z;
    auto=fit;
    paint();
  }
  function zoom(next,cx=surface.clientWidth/2,cy=surface.clientHeight/2) {
    const scale=clamp(.025,next,draggable?3:12);
    x=cx-(cx-x)*scale/z;
    y=cy-(cy-y)*scale/z;
    z=scale;
    auto=false;
    paint();
  }
  const point=e=>{
    const rect=surface.getBoundingClientRect();
    return {x:e.clientX-rect.left,y:e.clientY-rect.top};
  };
  function measureTouches(){
    const [a,b]=pointers.values();
    return b ? {x:(a.x+b.x)/2,y:(a.y+b.y)/2,gap:Math.hypot(a.x-b.x,a.y-b.y)} : a;
  }
  surface.addEventListener('wheel',e=>{
    if(e.target.closest('textarea'))return;
    e.preventDefault();
    const p=point(e);
    zoom(z*Math.exp(-clamp(-.5,e.deltaY*(e.deltaMode ? .06 : .0018),.5)),p.x,p.y);
  },{passive:false});
  surface.onpointerdown=e=>{
    if(e.target.closest('textarea')){shifted=false;return}
    if(e.button!==0||pointers.size===2)return;
    pointers.set(e.pointerId,point(e));
    if(pointers.size===1) {
      shifted=false;
      drag=draggable?.(e.target.closest('[data-node]'));
    }else{
      shifted=true;
      drag?.end();
      drag=null;
    }
    e.target.setPointerCapture(e.pointerId);
  };
  surface.onpointermove=e=>{
    if(!pointers.has(e.pointerId))return;
    const prev=measureTouches(),p=point(e);
    if(!shifted&&Math.hypot(p.x-prev.x,p.y-prev.y)<4)return;
    shifted=true;
    surface.classList.add('moving');
    pointers.set(e.pointerId,p);
    const next=measureTouches();
    const dx=next.x-prev.x,dy=next.y-prev.y;
    if(drag){drag.move(dx/z,dy/z);return}
    auto=false;
    x+=dx;y+=dy;
    if(next.gap&&prev.gap)zoom(z*next.gap/prev.gap,next.x,next.y);
    else paint();
  };
  surface.onpointerup=surface.onpointercancel=e=>{
    if(!pointers.delete(e.pointerId))return;
    if(!pointers.size){
      if(shifted)drag?.end();
      drag=null;
      surface.classList.remove('moving');
    }
  };
  surface.addEventListener('click',e=>{
    if(shifted&&e.detail){e.preventDefault();e.stopImmediatePropagation()}
  },true);
  const controls=mode=>{
    if(mode==='fit')center();
    else if(mode==='actual')zoom(1);
    else if(mode==='out'||mode==='in')zoom(z*(mode==='in'?1.3:1/1.3));
  };
  new ResizeObserver(()=>{if(auto)center()}).observe(surface);
  return {
    controls,center,
    double(e){
      const p=point(e);
      if(auto)zoom(Math.max(1,z*2),p.x,p.y);else center();
    },
    get auto(){return auto},
    snapshot:()=>({x,y,z,auto}),
    restore(pos){
      if(!pos||pos.auto)return center();
      ({x,y,z,auto}=pos);
      paint();
    }
  };
}

// These media elements are replaced dynamically by imports, renders and dialogs.
// Track decoding and playback independently from the model's job progress.
export function watchMedia(){
  function track(image){
    image.draggable=false;
    image.toggleAttribute('data-loading',!!image.getAttribute('src')&&!image.complete);
  }
  const observer=new MutationObserver(records=>{
    for(const record of records){
      if(record.type==='attributes'){
        if(record.target.matches('img'))track(record.target);
        continue;
      }
      for(const node of record.addedNodes){
        if(node.nodeType!==1)continue;
        if(node.matches('img'))track(node);
        else if(node.childElementCount)node.querySelectorAll('img').forEach(track);
      }
    }
  });
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
  const clear=e=>e.target.removeAttribute('data-loading');
  document.addEventListener('loadedmetadata',e=>{
    if(e.target.preload==='metadata'&&e.target.paused)clear(e);
  },true);
  for(const type of ['load','error','abort','loadeddata','canplay','playing','seeked','ended','emptied']){
    document.addEventListener(type,e=>{
      if(e.target.matches?.('video,img'))clear(e);
    },true);
  }
  for(const type of ['loadstart','waiting','seeking']){
    document.addEventListener(type,e=>{
      const video=e.target;
      if(video.matches?.('video')&&video.readyState<3)video.setAttribute('data-loading','');
    },true);
  }
}

export function createGallery(getProject) {
  const modal=q('#magnifier'),surface=q('#large-view'),img=q('#large-view img');
  let index,source;
  const camera=viewport(surface,img,
    ()=>({x:0,y:0,w:img.naturalWidth,h:img.naturalHeight}),
    scale=>q('#large-percent').textContent=Math.round(scale*100)+'%');
  function show(i,kind='frames'){
    const p=getProject();
    const src=p[kind][i];
    if(!src)return;
    source=kind;
    index=i;
    const label=kind==='images'?(i?'参考图':'产品主体'):p.shots[i]?.title||'预览图';
    q('#large-title').textContent=pad(i)+' · '+label;
    q('#large-save').download=(kind==='images'?'reference-':'shot-')+pad(i)+(src.endsWith('.webp')?'.webp':'.jpg');
    q('#large-save').href=src;
    img.alt=label;
    img.style.visibility='hidden';
    q('#large-size').textContent='';
    if(!modal.open)modal.showModal();
    img.onload=()=>{
      camera.center();
      img.style.visibility='visible';
      q('#large-size').textContent=img.naturalWidth+' × '+img.naturalHeight;
    };
    img.onerror=()=>{q('#large-size').textContent='图片加载失败'};
    img.src=src;
    sync();
  }
  function sync(){
    if(!modal.open)return;
    const list=getProject()[source];
    if(source==='images'&&list[index]&&img.getAttribute('src')!==list[index])return show(index,source);
    q('#large-number').textContent=pad(index)+' / '+list.length;
    q('#large-next').disabled=q('#large-prev').disabled=list.filter(Boolean).length<2;
  }
  function step(delta){
    const list=getProject()[source];
    for(let n=1;n<list.length;n++){
      const next=(index+n*delta+list.length)%list.length;
      if(list[next])return show(next,source);
    }
  }
  q('#large-next').onclick=()=>step(1);
  q('#large-prev').onclick=()=>step(-1);
  q('#large-close').onclick=()=>modal.close();
  q('#large-bar').onclick=e=>camera.controls(e.target.closest('[data-zoom]')?.dataset.zoom);
  surface.ondblclick=camera.double;
  // Allow preview directly from every thumbnail, including the group and film
  // covers. Handling the first click also makes a double tap safe on touchscreens.
  function preview(e){
    const target=e.target;
    if(!target.matches('img'))return;
    const url=target.getAttribute('src'),p=getProject();
    const example=target.closest('#example,#details');
    const asset=target.closest('[data-asset-index]');
    const result=target.closest('[data-preview],.flow-frame');
    let i,kind;
    if(example){
      const match=url?.match(/^(ref|shot)-(\d+)\.webp$/);
      if(!match)return;
      i=Number(match[2]);
      kind=match[1]==='ref'?'images':'frames';
    }else if(asset){
      kind='images';i=Number(asset.dataset.assetIndex);
    }else if(result){
      kind='frames';i=Number(result.dataset.preview??result.dataset.node.slice(6));
    }else if(target.closest('[data-node="assets"]')){
      kind='images';i=0;
    }else if(target.closest('.flow-poster')){
      kind='frames';i=0;
    }else return;
    if(!p?.[kind]?.[i])return;
    e.stopPropagation();
    show(i,kind);
  }
  // Run inside the viewport so its drag guard can suppress post-drag clicks.
  for(const root of ['#flow-canvas','#canvas','#mobile','#details','#shots','#shot-editor','#assets']){
    q(root).addEventListener('dblclick',preview,true);
    q(root).addEventListener('click',preview,true);
  }
  modal.onclick=e=>{if(e.target===modal)modal.close()};
  modal.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();step(e.key==='ArrowRight'?1:-1);
    }
    if(['+','=','-','0'].includes(e.key))camera.controls(e.key==='0'?'fit':e.key==='-'?'out':'in');
  };
  modal.onclose=()=>{
    img.removeAttribute('src');
    q('#large-save').removeAttribute('href');
  };
  return {show,sync};
}

// The marquee lives outside the zoomed layer. Hit-test in screen coordinates,
// including when users have moved nodes or panned and zoomed the canvas.
function nodeSelection(area,nodes,editNodes) {
  const box=q('#flow-marquee'),remove=q('#node-delete'),undo=q('#node-undo'),restore=q('#node-restore');
  const editable=target=>target.closest('textarea,input,select,[contenteditable],dialog');
  let selected=new Set(),drag,swallowClick=false,locked=false;
  function select(ids){
    selected=ids;
    for(const [id,n] of nodes)n.el.classList.toggle('selected',ids.has(id));
    remove.textContent=ids.size?'删除 ('+ids.size+')':'删除';
    remove.disabled=locked||!ids.size;
  }
  function cancel(){
    drag=null;
    box.hidden=true;
    area.classList.remove('selecting');
  }
  function clear(){cancel();select(new Set())}
  function act(action){
    if(locked||drag)return;
    const ids=[...selected];
    clear();
    area.focus({preventScroll:true});
    editNodes(action,ids);
  }
  remove.onclick=()=>act('delete');
  undo.onclick=()=>act('undo');
  restore.onclick=()=>act('restore');
  area.addEventListener('pointerdown',e=>{
    if(e.button!==0||!e.isPrimary)return;
    swallowClick=false;
    if(!(e.ctrlKey||e.metaKey)||editable(e.target)){
      if(selected.size)clear();
      return;
    }
    e.preventDefault();e.stopImmediatePropagation();
    swallowClick=true;
    area.focus({preventScroll:true});
    area.setPointerCapture(e.pointerId);
    drag={pointer:e.pointerId,x:e.clientX,y:e.clientY,id:e.target.closest('[data-node]')?.dataset.node};
    area.classList.add('selecting');
  },true);
  function measure(e){
    if(box.hidden&&Math.hypot(drag.x-e.clientX,drag.y-e.clientY)<4)return;
    const x=Math.min(drag.x,e.clientX),y=Math.min(drag.y,e.clientY);
    const right=Math.max(drag.x,e.clientX),bottom=Math.max(drag.y,e.clientY);
    const areaBox=area.getBoundingClientRect(),hits=new Set();
    for(const [id,n] of nodes){
      if(n.el.hidden)continue;
      const r=n.el.getBoundingClientRect();
      if(r.right>x&&r.left<right&&r.bottom>y&&r.top<bottom)hits.add(id);
    }
    Object.assign(box.style,{left:x-areaBox.left+'px',top:y-areaBox.top+'px',width:right-x+'px',height:bottom-y+'px'});
    box.hidden=false;
    select(hits);
  }
  area.addEventListener('pointermove',e=>{
    if(drag?.pointer!==e.pointerId)return;
    e.stopImmediatePropagation();
    measure(e);
  },true);
  area.addEventListener('pointerup',e=>{
    if(drag?.pointer!==e.pointerId)return;
    e.stopImmediatePropagation();
    measure(e);
    if(box.hidden){
      const id=drag.id,ids=id?new Set(selected):new Set();
      if(id){if(ids.has(id))ids.delete(id);else ids.add(id)}
      select(ids);
    }
    cancel();
  },true);
  area.addEventListener('lostpointercapture',e=>{if(drag?.pointer===e.pointerId)clear()});
  area.addEventListener('click',e=>{
    if(swallowClick&&e.detail){e.preventDefault();e.stopImmediatePropagation()}
  },true);
  document.addEventListener('keydown',e=>{
    if(!area.getClientRects().length||e.isComposing||editable(e.target)||q('dialog[open]')||e.altKey)return;
    if(e.key==='Escape'){clear();return}
    const modified=e.ctrlKey||e.metaKey;
    const revert=modified&&!e.shiftKey&&e.key.toLowerCase()==='z';
    const del=selected.size&&(e.key==='Delete'||e.key==='Backspace');
    if(!del&&!revert)return;
    e.preventDefault();
    if(!e.repeat)(revert?undo:remove).click();
  });
  return {clear,update(busy,canUndo,missing){
    locked=busy;
    remove.disabled=busy||!selected.size;
    undo.disabled=busy||!canUndo;
    restore.hidden=!missing;
    restore.disabled=busy;
  }};
}

export function createBoard({getProject,showImage,showShot,playMovie,editNodes,canUndo}) {
  const host=q('#studio'),board=q('#board'),canvas=q('#flow-canvas'),area=q('#flow-view');
  const links=q('#flow-links'),button=q('#layout'),bar=q('#flow-bar');
  // Reuse the card controls. Keep their references across graph rebuilds.
  const scriptField=q('#main-script'),plan=q('#plan'),upload=q('#drop'),sample=q('#sample');
  const slots=new Map(),nodes=new Map(),paths=[];
  const selection=nodeSelection(area,nodes,editNodes);
  let branch,layout,active=false,positions={},started=false;
  const views={};
  const rect=(list=[...nodes.values()])=>{
    list=list.filter(n=>n&&!n.el.hidden);
    if(!list.length)return;
    const x=Math.min(...list.map(n=>n.x));
    const y=Math.min(...list.map(n=>n.y-n.h/2));
    return {x,y,w:Math.max(...list.map(n=>n.x+n.w))-x,h:Math.max(...list.map(n=>n.y+n.h/2))-y,max:1.3};
  };
  function place(n){
    n.el.style.transform='translate('+n.x+'px,'+(n.y-n.h/2)+'px)';
  }
  function wire(edge){
    const {a,b,path}=edge;
    // Route the outer column through the gaps between the inner cards.
    const x=a.x+a.w, via=a.outer&&x<164&&b.x>164?164:x;
    const bend=Math.max(36,(b.x-via)*.52);
    path.setAttribute('d','M'+x+' '+a.y+(via===x?'':' H'+via)+' C'+(via+bend)+' '+a.y+' '+(b.x-bend)+' '+b.y+' '+b.x+' '+b.y);
  }
  function savePositions(){
    try{localStorage.setItem('board-offsets-'+branch,JSON.stringify(positions))}catch{}
  }
  function sourceOffsets(){
    return getProject().images.map((_,i)=>positions['source'+i]);
  }
  function setSourceOffsets(offsets){
    for(const id of Object.keys(positions))if(/^source\d+$/.test(id))delete positions[id];
    offsets.forEach((pair,i)=>{if(pair)positions['source'+i]=pair});
    savePositions();
  }
  function dragNode(el){
    if(!el)return;
    const key=el.dataset.node,n=nodes.get(key);
    el.focus({preventScroll:true});
    return {
      move(dx,dy){
        n.x+=dx;n.y+=dy;
        place(n);
        for(const edge of paths)if(edge.a===n||edge.b===n)wire(edge);
      },
      end(){
        positions[key]=[n.x-n.base,n.y-n.row];
        savePositions();
      }
    };
  }
  const camera=viewport(area,canvas,()=>rect(),(scale,x,y)=>{
    q('#scale-label').textContent=Math.round(scale*100)+'%';
    area.style.backgroundPosition=x+'px '+y+'px';
    area.style.backgroundSize=clamp(12,20*scale,32)+'px '+clamp(12,20*scale,32)+'px';
  },dragNode);
  function put(id,x,y,w,h,cls,handler,parts){
    const el=make(handler?'button':'div','flow-node '+cls);
    el.dataset.node=id;
    const offset=positions[id];
    const n={el,base:x,row:y,w,h,x:x+(Number(offset?.[0])||0),y:y+(Number(offset?.[1])||0)};
    el.style.width=w+'px';el.style.height=h+'px';
    el.append(...parts);
    el.onclick=handler;
    place(n);
    nodes.set(id,n);
    canvas.append(el);
    return el;
  }
  function connect(from,to){
    const path=connectPath(links,paths.length);
    const edge={path,a:nodes.get(from),b:nodes.get(to)};
    edge.a.el.classList.add('has-out');
    edge.b.el.classList.add('has-in');
    paths.push(edge);
    wire(edge);
  }
  function heading(name,txt){
    const title=make('span','flow-title');
    title.append(symbol(name),txt);
    return title;
  }
  function thumb(parent,url,label){
    const img=make('img','');
    img.draggable=false;img.alt=label;img.src=url;
    parent.append(img);
  }
  function focusInput(missingImage){
    const input=missingImage?upload:q('#brief');
    if(active){
      const node=input.closest('[data-node]');
      camera.center(rect([nodes.get(node.dataset.node)]),false);
    }else input.scrollIntoView({block:'center'});
    input.focus({preventScroll:true});
  }
  function makeGraph(p){
    selection.clear();
    nodes.clear();paths.length=0;
    links.replaceChildren();canvas.replaceChildren(links);
    const movie=p.branch==='video',total=p.images.length,cy=455;
    const rows=10, split=total>rows;
    const inputX=split?278:total?212:0;
    const planX=inputX+(movie?258:606),branchX=planX+(movie?388:300);
    const openBrief=()=>scriptField.querySelector('[data-expand]').click();
    for(const [i,url] of p.images.entries()){
      const role=i?'参考图':'产品主体';
      const view=make('button','flow-source-view');
      view.title='放大查看图片 '+pad(i);
      view.onclick=()=>showImage(i,'images');
      thumb(view,url,role);
      const txt=make('span','');
      txt.append(make('b','',role),make('span','flow-minor','图片 '+pad(i)));
      view.append(txt);
      const replace=make('button','','替换');
      replace.dataset.replace=i;
      replace.setAttribute('aria-label','替换'+role+' '+pad(i));
      replace.title='选择新图，或拖入一张图片替换';
      const star=make('button','flow-icon');
      star.dataset.primary=i;
      star.title=i?'设为产品主体':'当前产品主体';
      star.setAttribute('aria-label','将图片 '+pad(i)+' 设为产品主体');
      star.setAttribute('aria-pressed',String(i===0));
      star.innerHTML=icon('star');
      const remove=make('button','flow-icon');
      remove.dataset.remove=i;
      remove.title='移除图片 '+pad(i);
      remove.setAttribute('aria-label',remove.title);
      remove.innerHTML=icon('close');
      const outer=split&&i<rows;
      const y=split?cy+(i%rows-(rows-1)/2)*92+(outer?-23:23):cy+(i-(total-1)/2)*92;
      const src=put('source'+i,outer?-464:-126,y,290,76,'flow-source',null,[view,star,replace,remove]);
      nodes.get('source'+i).outer=outer;
      src.dataset.assetIndex=i;
    }
    const materials=put('assets',inputX,cy,212,total?312:238,'flow-main',null,
      [heading('layers',movie?'视频素材':'图片素材')]);
    if(total){
      thumb(materials,p.images[0],'主体图');
      materials.append(make('span','flow-minor','1 张主体 · '+(total-1)+' 张参考'));
    }else materials.append(make('span','flow-minor flow-empty','拖入产品图和参考图'));
    for(let i=0;i<total;i++)connect('source'+i,'assets');
    if(!movie){
      put('direction',inputX+258,cy,302,338,'flow-main flow-brief',null,[]);
      connect('assets','direction');
    }
    const model=make('span','flow-model','GPT-6.3 ASTRA');
    put('planner',planX,cy,movie?316:242,movie?398:320,movie?'flow-main flow-brief':'flow-main',null,
      movie?[model]:[heading('text','套图总策划'),model,make('span','flow-copy')]);
    connect(movie?'assets':'direction','planner');
    for(let i=0;i<9;i++){
      const row=cy+(i-4)*102;
      const edit=()=>getProject().shots[i]?showShot(i):openBrief();
      const data=make('span','flow-text');
      data.append(make('b','flow-name'),make('span','flow-minor'));
      const script=put('script'+i,branchX,row,250,78,'flow-script',edit,
        [make('b','flow-num',pad(i)),data]);
      script.title=movie?'查看与编辑分镜脚本':'查看与编辑图片脚本';
      const gen=put('render'+i,branchX+297,row,143,64,'flow-gen',()=>{
        const current=getProject();
        if(!current.shots[i])return openBrief();
        const action=q('#shots [data-index="'+i+'"]');
        if(action&&!action.disabled)action.click();
        else edit();
      },[symbol('spark'),make('span','')]);
      gen.title='单张生成 · GPT Image 2.6 Sunburst';
      const frame=put('result'+i,branchX+486,row,108,90,'flow-frame',()=>{
        if(getProject().frames[i])showImage(i);else edit();
      },[make('span','')]);
      frame.setAttribute('aria-label','第 '+(i+1)+' 张预览');
      connect('planner','script'+i);
      connect('script'+i,'render'+i);
      connect('render'+i,'result'+i);
    }
    if(movie){
      put('film',branchX+689,cy,206,296,'flow-main flow-film',()=>{
        if(getProject().url)playMovie();else q('#run').click();
      },[heading('video','九镜成片'),make('span','flow-poster'),make('span','flow-minor','Muse Video 2.0'),
        make('span','flow-model'),make('span','flow-action')]);
      for(let i=0;i<9;i++)connect('result'+i,'film');
    }
    q('[data-zoom="movie"]').hidden=!movie;
    area.setAttribute('aria-label',(movie?'九镜视频':'批量图片')+'画布，拖动空白处平移，滚轮缩放，Ctrl 拖动框选，Delete 删除，Ctrl+Z 撤销');
  }
  function syncGraph(removed){
    const missing=new Set(removed);
    for(const [id,n] of nodes){
      n.el.hidden=missing.has(id);
      n.el.classList.remove('has-in','has-out');
    }
    for(const {a,b,path} of paths){
      const connected=!a.el.hidden&&!b.el.hidden;
      path.parentNode.style.display=connected?'':'none';
      path.classList.remove('lit');
      if(connected){a.el.classList.add('has-out');b.el.classList.add('has-in')}
    }
  }
  let lastRemoved;
  let previousImages=[];
  function refresh(busy=false,switching=false) {
    const p=getProject();
    if(!active||!p||host.hidden)return;
    const changed=branch!==p.branch;
    if(changed){
      if(branch)views[branch]=camera.snapshot();
      branch=p.branch;
      positions={};
      try{positions=JSON.parse(localStorage.getItem('board-offsets-'+branch)||'{}')||{}}catch{}
    }
    const shape=branch+'-'+p.images.length;
    const rebuild=changed||layout!==shape;
    if(rebuild){
      layout=shape;
      previousImages=p.images.slice();
      makeGraph(p);
    }
    if(rebuild||lastRemoved!==p.removedNodes){
      const addedBack=(lastRemoved?.length||0)>(p.removedNodes?.length||0);
      lastRemoved=p.removedNodes;
      selection.clear();
      syncGraph(lastRemoved);
      if(!rebuild&&addedBack&&camera.auto)camera.center();
    }
    selection.update(busy||switching,canUndo(),lastRemoved?.length);
    if(rebuild){
      if(changed)camera.restore(views[branch]);
      else camera.center();
    }
    const el=id=>nodes.get(id).el;
    const movie=branch==='video',total=p.frames.filter(Boolean).length;
    if(!canvas.contains(scriptField)){
      move(upload,el('assets'));
      move(sample,el('assets'));
      const input=el(movie?'planner':'direction');
      move(scriptField,input,input.firstChild);
      move(plan,el('planner'));
      upload.textContent='＋ 上传图片 · '+p.images.length+'/'+MAX_IMAGES;
      sample.textContent='载入山地熊示例';
    }
    const assetsLocked=sample.disabled;
    for(const [i,src] of p.images.entries()){
      const node=el('source'+i);
      node.querySelector('[data-replace]').disabled=upload.disabled;
      for(const action of node.querySelectorAll('[data-primary],[data-remove]'))action.disabled=assetsLocked;
      if(src===previousImages[i])continue;
      node.querySelector('img').src=src;
      if(i===0)el('assets').querySelector('img').src=src;
      previousImages[i]=src;
    }
    if(!movie){
      el('direction').classList.toggle('complete',!!p.brief.trim());
      el('planner').querySelector('.flow-copy').textContent=p.shots.length
        ? p.shots.map((s,i)=>pad(i)+' '+s.title).join(' · ')
        : '结合产品图、参考素材和全局要求，规划九张不同角度的品牌图。';
    }
    el('planner').classList.toggle('working',busy&&(!p.shots.length||!!p.pending.plan));
    el('planner').classList.toggle('complete',!!p.shots.length);
    el('assets').classList.toggle('complete',!!p.images.length);
    for(let i=0;i<9;i++){
      const shot=p.shots[i],image=p.frames[i],pending=!!p.pending['frame'+i];
      const script=el('script'+i),gen=el('render'+i),frame=el('result'+i);
      script.querySelector('.flow-name').textContent=shot?.title||(movie?'分镜脚本':workflow.types[i][0]);
      script.querySelector('.flow-minor').textContent=movie?timing(i,p.duration)+(shot?' · '+shot.action:''):shot?.action||'待细化';
      gen.lastChild.textContent=pending?(busy?'生成中':'待续查'):image?'重新生成':movie?'分镜生图':'生成图片';
      script.classList.toggle('complete',!!shot);
      gen.classList.toggle('complete',!!image);
      gen.classList.toggle('working',pending&&busy);
      frame.classList.toggle('complete',!!image);
      frame.classList.toggle('generating',busy&&pending);
      if(image){
        if(frame.firstElementChild?.getAttribute('src')!==image){
          frame.replaceChildren();thumb(frame,image,'第 '+(i+1)+' 张');
        }
        frame.title='点击放大查看';
      }else{
        frame.textContent=pending?(busy?'生成中':'等待回执'):shot?'待出图':'待生成';
        frame.title=shot?'查看分镜脚本':'编辑脚本要求';
      }
    }
    if(movie) {
      const film=el('film'),poster=film.querySelector('.flow-poster');
      film.querySelector('.flow-model').textContent=p.duration+' 秒 · 720p';
      const filming=busy&&!p.url&&!!(p.task||p.pending.film);
      poster.classList.toggle('generating',filming);
      poster.style.setProperty('--done',p.task&&p.progress?p.progress+'%':'0%');
      if(p.frames[0]){
        if(poster.firstElementChild?.getAttribute('src')!==p.frames[0]){
          poster.replaceChildren();thumb(poster,p.frames[0],'成片封面');
        }
        if(p.url&&!poster.querySelector('.flow-symbol'))poster.append(symbol('play'));
        if(!p.url)poster.querySelector('.flow-symbol')?.remove();
      }else poster.textContent='等待九张分镜';
      film.querySelector('.flow-action').textContent=p.url?'播放成片':p.task?'视频生成 '+(p.progress||0)+'%':total+' / 9 张 · '+(busy?'运行中':'批量运行');
      film.classList.toggle('complete',!!p.url);
      film.classList.toggle('working',filming);
    }
    for(const edge of paths){
      edge.path.classList.toggle('live',edge.b.el.classList.contains('working'));
      edge.path.classList.toggle('done',edge.a.el.classList.contains('complete'));
    }
  }
  function move(id,parent,before=null){
    const el=typeof id==='string'?q(id):id;
    if(!slots.has(el)) {
      const slot=document.createComment(el.id||el.className);
      el.before(slot);slots.set(el,slot);
    }
    parent.insertBefore(el,before);
  }
  function setLayout(next) {
    if(active===next)return;
    selection.clear();
    active=next;
    host.classList.toggle('canvas-mode',active);
    board.hidden=!active;
    q('.results').hidden=active;
    button.setAttribute('aria-pressed',String(active));
    button.querySelector('span').textContent=active?'卡片模式':'画布模式';
    if(active){
      q('#output video')?.pause();
      move('.switch',bar,bar.firstChild);
      move('#parameters',bar);
      move('#reference-open',bar);
      move('#new',bar);
      move('#run',bar);
      move('#job-info',q('#flow-base'));
      refresh(q('#run').textContent==='处理中…');
      camera.restore(views[branch]);
    }else{
      views[branch]=camera.snapshot();
      for(const [el,slot] of slots)slot.after(el);
      upload.textContent='＋ 上传或拖入图片';
      sample.textContent='载入山地熊示例素材与要求';
    }
    try{localStorage.setItem('studio-layout',active?'canvas':'cards')}catch{}
    try{
      const address=new URL(location.href);
      if(active)address.searchParams.set('view','canvas');
      else address.searchParams.delete('view');
      history.replaceState(history.state,'',address);
    }catch{}
  }
  button.onclick=()=>setLayout(!active);
  q('#flow-base').onclick=e=>{
    const how=e.target.closest('[data-zoom]')?.dataset.zoom;
    if(!how)return;
    if(how==='reset'){
      positions={};
      savePositions();
      for(const n of nodes.values()){n.x=n.base;n.y=n.row;place(n)}
      paths.forEach(wire);
      camera.center();
    }else if(how==='start'||how==='rows'||how==='movie'){
      const ids=how==='movie'?['film']:how==='start'?['assets','planner']:['script0','result8'];
      camera.center(rect(ids.map(id=>nodes.get(id))),false);
    }else camera.controls(how);
  };
  const mark=(el,on)=>{
    for(const edge of paths)if(edge.a.el===el||edge.b.el===el)edge.path.classList.toggle('lit',on);
  };
  area.onpointerover=e=>mark(e.target.closest('[data-node]'),true);
  area.onpointerout=e=>mark(e.target.closest('[data-node]'),false);
  area.onfocusin=e=>{
    const n=nodes.get(e.target.closest('[data-node]')?.dataset.node);
    if(n&&e.target.matches(':focus-visible')){
      const box=n.el.getBoundingClientRect(),outer=area.getBoundingClientRect();
      if(box.x<outer.x||box.right>outer.right||box.y<outer.y||box.bottom>outer.bottom)camera.center(rect([n]),false);
    }
  };
  area.onkeydown=e=>{
    if(e.target.closest('textarea'))return;
    if(['+','=','-','0'].includes(e.key))camera.controls(e.key==='0'?'fit':e.key==='-'?'out':'in');
  };
  function start(){
    if(started)return;
    started=true;
    button.disabled=false;
    let choice=new URL(location.href).searchParams.get('view');
    if(!choice)try{choice=localStorage.getItem('studio-layout')}catch{}
    setLayout(choice==='canvas');
  }
  return {start,refresh,focusInput,sourceOffsets,setSourceOffsets};
}
