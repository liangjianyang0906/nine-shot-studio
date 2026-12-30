import {loadProject,saveProject,exchangeDraft,runProject,toJpeg,workingCopy,needsImage,MAX_IMAGES} from './jobs.js';
import {createBoard,createGallery,watchMedia} from './board.js';
import {setupReference} from './reference.js';
watchMedia();
const ui=selector=>document.querySelector(selector);
const video=()=>project.branch==='video';
const fields=['brand','ratio','platform'];
const empty=(branch,revision=0)=>({
  branch,revision,brand:'Scandihome山地熊',platform:'小红书',
  ratio:branch==='video'?'9:16':'4:5',duration:18,images:[],brief:'',shots:[],frames:[],pending:{}
});
let project, busy=false, ready=false, switching=false, importing=null;
const demo={images:workflow.names.map((_,i)=>'ref-'+i+'.webp'),frames:workflow.shots.map((_,i)=>'shot-'+i+'.webp'),shots:workflow.shots};
const gallery=createGallery(()=>editing()?project:demo);
const nodeHistory={video:[],photo:[]},leftRevision={};
const historyForDraft=()=>nodeHistory[project.branch];
const board=createBoard({getProject:()=>workingCopy(project),showImage:gallery.show,showShot,playMovie,
  editNodes,canUndo:()=>historyForDraft().length>0});
const pending=()=>Object.keys(project.pending||{}).length>0||!!(project.task&&!project.url);
const count=()=>project.frames.filter(Boolean).length;
const complete=()=>video()?!!project.url:count()===9;
const globalChange=()=>project.edits?.brief!==undefined;
const hasChanges=()=>globalChange()||Object.keys(project.edits?.shots||{}).length>0;
const editing=()=>!!project&&!ui('#studio').hidden;
const notify=(msg,error=false)=>{
  ui('#progress').textContent=msg;
  ui('#progress').classList.toggle('error',error);
};
const report=error=>notify(error.message||'请稍后重试',true);
function showProgress(){
  const bar=ui('#job-progress');
  bar.hidden=!busy;
  const film=project.task&&!project.url;
  const creating=project.pending.plan||project.pending.film||project.resumeOptions?.index!==undefined;
  const percent=importing??(film?project.progress:creating?0:count()/9*100);
  // Keep unknown waits moving without claiming an invented percentage.
  const measured=percent>0&&percent<100;
  bar.style.setProperty('--done',measured?percent+'%':'0%');
  bar.classList.toggle('measured',measured);
  if(measured)bar.setAttribute('aria-valuenow',Math.round(percent));
  else bar.removeAttribute('aria-valuenow');
  bar.setAttribute('aria-label',ui('#progress').textContent||'任务进度');
  for(const tile of document.querySelectorAll('.tile[data-shot]')){
    tile.querySelector('.picture').classList.toggle('generating',busy&&!!project.pending['frame'+tile.dataset.shot]);
  }
}
function updateControls() {
  const locked=busy||switching||pending();
  ui('#duration-field').hidden=!video();
  for(const el of document.querySelectorAll('#parameters select,#sample,#assets [data-primary],#assets [data-remove]'))el.disabled=locked;
  for(const el of document.querySelectorAll('[data-branch],#new,#create,#drop,#reference-open,#assets [data-replace],#other-drafts button'))el.disabled=busy||switching;
  ui('#drop').title=pending()?'上传后另存为新稿，原任务和回执保留':'选择图片或直接拖入，最多 '+MAX_IMAGES+' 张';
  for(const el of document.querySelectorAll('[data-index]'))el.disabled=locked||!ready;
  ui('#plan').disabled=locked||!ready;
  ui('#run').disabled=busy||switching||!ready||(!pending()&&complete()&&!hasChanges());
  ui('#plan').textContent=project.shots.length?(video()?'重新策划九镜脚本':'重新策划九张脚本'):video()?'生成九镜脚本':'生成九张图片脚本';
  const run=ui('#run');
  run.textContent=busy?'处理中…':pending()?'继续查询并运行':hasChanges()?'按新稿批量运行':complete()?'已完成':'开始批量运行';
  if(!busy&&!pending()&&!hasChanges()&&!complete()){
    const detail=document.createElement('span');
    detail.textContent=video()?' · '+project.duration+' 秒成片':' · 九张图片';
    run.append(detail);
  }
  ui('#status').textContent=(busy?'运行中':'我的项目')+' · '+count()+' / 9 张'+(hasChanges()?' · 有新稿':'');
  ui('#edit-note').textContent=busy||pending()?'编辑内容留作下次运行，本次继续使用原稿。':
    globalChange()?'主脚本已修改，下次批量运行会重新策划九张。':
    hasChanges()?'分镜已修改，运行时使用新稿。':'';
  for(const note of document.querySelectorAll('[data-script-note]')){
    const changed=project.edits?.shots?.[note.dataset.scriptNote];
    note.textContent=busy||pending()?'编辑内容留作下次运行。':changed?'已修改 · 下次运行使用新稿':'';
  }
  ui('#meta').textContent=project.platform+' · '+project.ratio+(video()?' · '+project.duration+' 秒 · 720p':'');
  showProgress();
  board.refresh(busy,switching);
  gallery.sync();
}
function resetFilm(){
  delete project.task;delete project.url;delete project.progress;delete project.cost;
}
function invalidate(){
  if(globalChange())project.brief=project.edits.brief;
  delete project.edits;
  resetFilm();
  project.shots=[];project.frames=[];project.pending={};
}
function confirmReset(index){
  if(!project.shots.length&&!count()&&!project.url)return true;
  if(index===undefined)return confirm('修改上游内容会清空当前脚本、分镜和成片。确认继续？');
  const name=index===0?'产品主体':'参考图 '+String(index+1).padStart(2,'0');
  return confirm('替换'+name+'会清空分镜脚本、已生成的图片'+(video()?'和成片':'')+'。其他素材和全局要求会保留。确认替换？');
}
function persist(){return saveProject(project).catch(error=>{report(error);throw error})}
// Fixed nodes are part of the nine-shot template. Remove them and their edges
// from this draft, keeping the stored scripts and paid outputs recoverable.
// Source deletions also remove the corresponding images from future requests.
async function editNodes(action,ids=[]){
  if(busy||switching||!editing()||ui('dialog[open]'))return;
  const stack=historyForDraft(),undo=action==='undo',restore=action==='restore';
  const last=stack.at(-1),removed=project.removedNodes||[];
  if((undo&&!last)||(restore&&!removed.length)||(action==='delete'&&!ids.length))return;
  const indexes=new Set(ids.filter(id=>/^source\d+$/.test(id)).map(id=>Number(id.slice(6))));
  const fixed=ids.filter(id=>!id.startsWith('source')&&!removed.includes(id));
  if((indexes.size||(undo&&last.inputs))&&pending()){
    return notify('有任务等待回执，暂时不能更改它使用的素材。请先取回任务。',true);
  }
  if(indexes.size&&!confirmReset())return;
  switching=true;
  updateControls();
  await writing.get(project)?.done;
  const before={...project},entry={fixed};
  let offsets;
  try{
    if(restore){
      project.removedNodes=[];
    }else if(undo){
      project.removedNodes=removed.filter(id=>!last.fixed.includes(id));
      if(last.inputs){
        // Preserve any new wording typed since the deletion.
        const text=workingCopy(project).brief;
        Object.assign(project,last.inputs);
        if(text!==workingCopy(project).brief){
          if(project.shots.length)project.edits={shots:{},...project.edits,brief:text};
          else project.brief=text;
        }
        offsets=last.offsets;
      }
    }else{
      project.removedNodes=[...removed,...fixed];
      if(indexes.size){
        const {images,shots,frames,edits,brief,task,url,progress,cost}=project;
        entry.inputs={images,shots,frames,edits,brief,task,url,progress,cost};
        entry.offsets=board.sourceOffsets();
        const keep=(_,i)=>!indexes.has(i);
        offsets=entry.offsets.filter(keep);
        project.images=images.filter(keep);
        invalidate();
      }
    }
    await saveProject(project);
  }catch(error){
    if(undo&&last.inputs)for(const key of Object.keys(last.inputs))project[key]=before[key];
    Object.assign(project,{removedNodes:undefined},before);
    switching=false;
    updateControls();
    return report(error);
  }
  if(restore){
    nodeHistory[project.branch]=stack.filter(item=>item.inputs).map(item=>({...item,fixed:[]}));
  }else if(undo)stack.pop();
  else stack.push(entry);
  if(offsets)board.setSourceOffsets(offsets);
  switching=false;
  if(offsets)display();
  else updateControls();
  notify(undo?'已撤销删除，节点和连线已恢复。':restore?'已补回流程节点和连线。':
    '已删除 '+ids.length+' 个节点 · Ctrl+Z 撤销');
}
function renderAssets(){
  ui('#quantity').textContent=project.images.length+' / '+MAX_IMAGES;
  ui('#assets').innerHTML=project.images.map((url,i)=>`<div class="asset" data-asset-index="${i}">
    <button data-asset-view="${i}" title="放大查看" aria-label="放大素材 ${i+1}"><img src="${url}" draggable="false" alt="图片 ${i+1}"></button>
    <button data-primary="${i}" title="${i?'设为产品主体':'当前产品主体'}" aria-label="将素材 ${i+1} 设为产品主体" aria-pressed="${i===0}">${icon('star')}</button>
    <button data-replace="${i}" aria-label="替换${i?'参考图':'产品主体'} ${i+1}">替换</button>
    <button data-remove="${i}" aria-label="移除图片 ${i+1}">×</button>
  </div>`).join('');
}
// Reuse the live card and player, including their edit handlers, in canvas dialogs.
const shotDialog=ui('#shot-editor'),movieDialog=ui('#movie-player');
function present(dialog,element){
  const slot=document.createComment('return');
  element.before(slot);
  dialog.append(element);
  const restore=()=>{
    element.querySelector('video')?.pause();
    if(slot.isConnected)slot.replaceWith(element);
    else element.remove();
  };
  dialog.onclose=restore;
  dialog.querySelector('.dialog-title button').onclick=()=>dialog.close();
  dialog.onclick=e=>{if(e.target===dialog)dialog.close()};
  dialog.showModal();
  dialog.scrollTop=0;
}
function playMovie(){
  const output=ui('#output');
  if(!project.url||!output.querySelector('video'))return;
  present(movieDialog,output);
  output.querySelector('video').play().catch(()=>{});
}
// Keep the editable DOM stable while progress, thumbnails and receipts change.
const enlarged=ui('#text-editor'),largeText=enlarged.querySelector('textarea');
let currentField;
function updateCount(){
  ui('#edit-count').textContent=largeText.value.length+' / '+largeText.maxLength+
    (busy||pending()?' · 下次运行生效':' · 自动保存');
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-expand]');
  if(!button)return;
  currentField=button.closest('.script-field').querySelector('textarea');
  ui('#edit-heading').textContent=currentField.getAttribute('aria-label')||'脚本文本';
  largeText.maxLength=currentField.maxLength;
  largeText.value=currentField.value;
  largeText.placeholder=currentField.placeholder;
  enlarged.showModal();
  largeText.focus();
  largeText.setSelectionRange(currentField.selectionStart,currentField.selectionEnd);
  updateCount();
});
largeText.oninput=()=>{
  currentField.value=largeText.value;
  currentField.dispatchEvent(new Event('input',{bubbles:true}));
  updateCount();
};
for(const close of enlarged.querySelectorAll('button'))close.onclick=()=>enlarged.close();
enlarged.onclose=()=>{currentField=null};

// Coalesce rapid typing without saving a separate copy of a running project.
const writing=new WeakMap();
function saveText(){
  const p=project;
  if(writing.has(p)){
    writing.get(p).again=true;
    return;
  }
  const state={again:false};
  writing.set(p,state);
  state.done=(async()=>{
    try{
      do{
        state.again=false;
        await saveProject(p);
      }while(state.again);
    }catch(error){
      if(p===project)report(error);
    }finally{writing.delete(p)}
  })();
}
function editScript(i,key,value){
  const p=project;
  const changes=p.edits??={shots:{}};
  const main=i===null;
  const fields=main?changes:(changes.shots[i]??={});
  const original=main?p.brief:p.shots[i]?.[key];
  if(!busy&&!pending()&&main&&!p.shots.length){
    p.brief=value;
    delete changes.brief;
  }else if(value===original&&!busy&&!pending())delete fields[key];
  else fields[key]=value;
  if(!main&&!Object.keys(fields).length)delete changes.shots[i];
  updateControls();
  saveText();
}
ui('#brief').oninput=e=>editScript(null,'brief',e.target.value);
setupReference({
  getProject:()=>project,
  ready:()=>ready,
  saveText,
  apply(value){
    const field=ui('#brief');
    const next=field.value.trim()?field.value+'\n\n'+value:value;
    if(field.value.endsWith(value))throw Error('这段提示词已在脚本末尾。');
    if(next.length>field.maxLength)throw Error('脚本还可添加 '+Math.max(0,field.maxLength-field.value.length-2)+' 字，请精简提示词后再追加。');
    field.value=next;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.scrollTop=field.scrollHeight;
    notify(pending()?'已追加到新稿，原任务仍使用提交时的脚本。':'已追加参考提示词，运行时将使用更新后的脚本。');
  }
});
function showShot(i){
  const tile=ui('.tile[data-shot="'+i+'"]');
  if(!tile?.querySelector('details'))return;
  shotDialog.querySelector('h2').textContent='编辑第 '+(i+1)+' 张脚本';
  tile.querySelector('details').open=true;
  present(shotDialog,tile);
}
function makeScriptFields(i,videoBranch,tile){
  const detail=document.createElement('details');
  detail.innerHTML='<summary>查看与编辑脚本</summary>';
  const inputs=[['action','画面动作',700],['art','生图提示词',2000]];
  if(videoBranch)inputs.push(['motion','运镜与声音',500]);
  for(const [key,title,max] of inputs){
    const field=document.createElement('div');
    field.className='script-field';
    const id='script-'+i+'-'+key;
    field.innerHTML='<div class="script-heading"><label for="'+id+'">'+title+'</label><button type="button" data-expand>放大编辑</button></div>';
    const input=document.createElement('textarea');
    input.id=id;input.dataset.field=key;input.rows=4;input.maxLength=max;
    input.setAttribute('aria-label','第 '+(i+1)+' 张 · '+title);
    input.oninput=()=>editScript(i,key,input.value);
    field.append(input);
    detail.append(field);
  }
  const note=document.createElement('small');
  note.dataset.scriptNote=i;
  const controls=document.createElement('div');
  controls.className='shot-actions';
  controls.innerHTML='<button data-index="'+i+'"></button>';
  tile.append(detail,note,controls);
}
function renderShots(){
  const videoBranch=video();
  ui('#result-title').textContent=videoBranch?'九镜视频 · 分镜与成片':'图片流程 · 九张品牌图';
  const outputs=ui('#output');
  if(project.url) {
    if(outputs.querySelector('video')?.src!==project.url){
      const player=document.createElement('video');
      player.controls=true;player.playsInline=true;player.src=project.url;
      const link=document.createElement('a');
      link.href=project.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='打开成片';
      outputs.replaceChildren(player,link);
    }
  }else outputs.replaceChildren();
  const tiles=ui('#shots');
  const draft=workingCopy(project);
  for(let i=0;i<9;i++){
    const s=draft.shots[i],image=project.frames[i];
    const number=String(i+1).padStart(2,'0');
    let tile=ui('.tile[data-shot="'+i+'"]');
    if(!tile){
      tile=document.createElement('section');
      tile.className='tile';
      tile.dataset.shot=i;
      tile.innerHTML='<header><b>'+number+'</b><strong></strong><small></small></header><div class="picture"></div>';
      tiles.append(tile);
    }
    tile.querySelector('strong').textContent=s?.title||(videoBranch?'分镜':workflow.types[i][0]);
    tile.querySelector('header small').textContent=videoBranch?timing(i,project.duration):'';
    const picture=tile.querySelector('.picture');
    if(!image){
      picture.textContent=project.pending?.['frame'+i]?(busy?'生成中':'等待回执'):s?'待出图':'待生成脚本';
    }else if(picture.querySelector('img')?.getAttribute('src')!==image){
      picture.innerHTML='<button data-preview="'+i+'" aria-label="放大第 '+(i+1)+' 张成图" title="点击放大查看"><img alt="第 '+(i+1)+' 张成图">'+icon('fit')+'</button>';
      picture.querySelector('img').src=image;
    }
    if(!s){
      tile.querySelectorAll('details,.shot-actions,[data-script-note]').forEach(el=>el.remove());
      continue;
    }
    if(!tile.querySelector('details'))makeScriptFields(i,videoBranch,tile);
    for(const input of tile.querySelectorAll('textarea')){
      const value=s[input.dataset.field]||'';
      if(input.value!==value)input.value=value;
    }
    const controls=tile.querySelector('.shot-actions');
    controls.querySelector('button').textContent=image?'重新生成':'生成本张';
    let link=controls.querySelector('a');
    if(!image)link?.remove();
    else if(!link||link.getAttribute('href')!==image){
      if(!link){
        link=document.createElement('a');link.download='shot-'+number+'.jpg';
        link.textContent='下载';controls.append(link);
      }
      link.href=image;
    }
  }
  updateControls();
}
function display(){
  ui('#duration').value=project.duration;
  const title=video()?'脚本文本':'全局文字与版式';
  ui('label[for="brief"]').textContent=title;
  ui('#brief').setAttribute('aria-label',title);
  ui('#brief').placeholder=video()?'输入创意、场景、人物或粘贴完整脚本':'填写主题、构图、配色和画面文字要求';
  const draftBrief=workingCopy(project).brief;
  if(ui('#brief').value!==draftBrief)ui('#brief').value=draftBrief;
  ui('#ratio option[value="4:5"]').disabled=video();
  for(const key of fields)ui('#'+key).value=project[key];
  for(const el of document.querySelectorAll('[data-branch]'))el.setAttribute('aria-pressed',el.dataset.branch===project.branch);
  ui('#other-drafts').replaceChildren(...(project.otherDrafts||[]).map((item,i,list)=>{
    const button=document.createElement('button');
    const time=new Date(item.savedAt).toLocaleString('zh-CN',{hour12:false});
    button.textContent=(item.waiting?'切回待取回任务':'切换草稿')+' · '+item.count+' 张'+(list.length>1?' · '+time:'');
    button.title='本机保存于 '+time+'，切换不会提交生成任务';
    button.onclick=()=>switchDraft(item.key);
    return button;
  }));
  ui('#models').textContent='GPT-6.3 ASTRA · GPT Image 2.6 Sunburst'+(video()?' · Muse Video 2.0':'');
  renderAssets();
  renderShots();
  notify(pending()?'任务待取回。可继续上传，自动另存新稿并保留原任务。':complete()?'已完成，请保存需要的结果。':'');
}
async function enter(branch){
  if(busy||switching)return;
  switching=true;
  if(project)updateControls();
  try{
    await openBranch(branch);
  }finally{
    switching=false;
    if(project)updateControls();
  }
}
async function openBranch(branch){
  if(project){
    await writing.get(project)?.done;
    leftRevision[project.branch]=project.revision;
  }
  const saved=await loadProject(branch);
  if(leftRevision[branch]!==saved?.revision)nodeHistory[branch]=[];
  ui('#shots').replaceChildren();
  project=saved||empty(branch);
  project.duration??=18;
  ui('#mobile video')?.pause();
  ui('#example').hidden=true;
  ui('#layout').hidden=false;
  ui('#studio').hidden=false;
  ui('#studio').inert=false;
  document.body.classList.remove('all');
  ui('#create').textContent='查看示例';
  ui('#create').classList.remove('primary');
  ui('#status').classList.remove('draft');
  ui('#play').hidden=true;
  ui('.readonly').textContent='我的项目';
  ui('h1').textContent='品牌创意工作台';
  try{localStorage.setItem('studio-branch',branch)}catch{}
  display();
  board.start();
  try{
    const state=await (await fetch('/api/ready',{cache:'no-store',signal:AbortSignal.timeout(12000)})).json();
    ready=state.configured&&state.receipts;
    if(state.version&&!ui('#version').textContent.includes(state.version)){
      ready=false;
      notify('工作流已发布新版，刷新页面后继续。');
      return;
    }
  }catch{ready=false}
  if(!ready)notify('生成服务尚未连接，稍后刷新可继续。',true);
  updateControls();
}
function leave(){
  if(busy)return;
  ui('#output video')?.pause();
  ui('#studio').hidden=true;
  ui('#layout').hidden=true;
  ui('#example').hidden=false;
  ui('#create').textContent='返回工作台';
  ui('#create').classList.add('primary');
  ui('#play').hidden=false;
  ui('.readonly').textContent='示例项目';
  ui('h1').textContent='Scandihome 山地熊 · 九镜广告';
  view(project.branch);
}
function enterError(){notify('无法读取本机草稿，请允许浏览器存储后刷新。',true)}
ui('#create').onclick=()=>{
  if(editing())leave();
  else enter(project.branch).catch(enterError);
};
for(const b of document.querySelectorAll('[data-branch]'))b.onclick=()=>{
  if(project.branch!==b.dataset.branch)enter(b.dataset.branch).catch(report);
};
// A submitted task always retains its exact input and request IDs. Only the
// active, unsent draft receives the extra files. Switching never calls a model.
async function switchDraft(key,images){
  if(switching||(busy&&!images))return;
  switching=true;
  const studio=ui('#studio');
  studio.inert=true;
  updateControls();
  try{
    await writing.get(project)?.done;
    let next=empty(project.branch,project.revision);
    if(key)next=await loadProject(key);
    else if(images){
      const {brand,platform,ratio,duration,brief,removedNodes}=workingCopy(project);
      Object.assign(next,{images,brand,platform,ratio,duration,brief,removedNodes});
    }
    if(key||pending())project=await exchangeDraft(project,next,key);
    else project=await saveProject({...next,otherDrafts:project.otherDrafts});
    nodeHistory[project.branch]=[];
    ui('#shots').replaceChildren();
    display();
    if(images)notify('补图稿已保存 · '+images.length+'/'+MAX_IMAGES+' 张。原任务可随时切回。');
  }catch(error){report(error)}
  finally{studio.inert=false;switching=false;updateControls()}
}
ui('#new').onclick=()=>{
  const message=pending()?'原任务和回执将保留在本机。确认新建空白草稿？':'新建将清空当前草稿和结果。确认新建？';
  if(confirm(message))return switchDraft();
};
async function importFiles(files,{example=false,index}={}){
  if(busy||switching||!files.length||(example&&pending()))return;
  const replacing=index!==undefined,fork=pending();
  if(replacing){
    if(!project.images[index])return;
    if(files.length!==1)return notify('每次只能替换一张图片，请拖入单张图片。',true);
  }else{
    const remaining=MAX_IMAGES-(example?0:project.images.length);
    if(files.length>remaining)return notify('每个流程最多上传 '+MAX_IMAGES+' 张图片，'+(remaining?'还可添加 '+remaining+' 张。':'请替换已有图片。'),true);
    if(!fork&&!confirmReset())return;
  }
  importing=0;
  busy=true;updateControls();
  try{
    notify('正在读取素材…');
    const converted=[];
    for(const file of await Promise.all(files)){
      converted.push(await toJpeg(file));
      importing=converted.length/files.length*100;
      notify('正在读取素材 · '+converted.length+' / '+files.length);
      showProgress();
    }
    if(replacing){
      if(converted[0]===project.images[index])return notify('所选图片与原图相同，已保留原图。');
      if(!fork&&!confirmReset(index))return notify('已取消替换，原图已保留。');
    }
    if(fork){
      const images=project.images.slice();
      if(replacing)images[index]=converted[0];
      else images.push(...converted);
      await switchDraft(undefined,images);
      return;
    }
    await writing.get(project)?.done;
    // Keep the old images and outputs intact until the browser accepts the save.
    const before={...project};
    invalidate();
    if(example){
      project.images=converted;project.brand='Scandihome山地熊';
      project.ratio=video()?'9:16':'4:5';project.platform='小红书';
      project.brief=video()?intro+'。'+concept+'\n'+workflow.continuity.join('\n'):'以黑色压缩袋为主体，突出手压排气和旅行收纳，九种角度展示袋身、气阀、卷口插扣和真实使用。';
    }else if(replacing){
      project.images=project.images.slice();
      project.images[index]=converted[0];
    }else project.images=project.images.concat(converted);
    try{await saveProject(project)}
    catch(error){Object.assign(project,before);throw error}
    nodeHistory[project.branch]=[];
    display();
    if(replacing)notify(index===0?'已替换产品主体。':'已替换参考图 '+String(index+1).padStart(2,'0')+'。');
  }catch(error){report(error)}
  finally{importing=null;busy=false;updateControls()}
}
ui('#sample').onclick=()=>{
  if((project.images.length||project.brief)&&!confirm('用示例素材和要求替换当前输入？'))return;
  const files=workflow.names.map((_,i)=>fetch('ref-'+i+'.webp').then(r=>r.blob()));
  return importFiles(files,{example:true});
};
ui('#studio').addEventListener('click',async e=>{
  const t=e.target.closest('[data-asset-view],[data-replace],[data-primary],[data-remove]');
  if(!t||t.disabled)return;
  const index=Number(t.closest('[data-asset-index]').dataset.assetIndex);
  if(t.hasAttribute('data-asset-view'))return gallery.show(index,'images');
  if(busy||switching)return;
  if(t.hasAttribute('data-replace')){
    const picker=ui('#replacement');
    picker.value='';
    picker.onchange=()=>importFiles([...picker.files],{index});
    return picker.click();
  }
  if(pending())return;
  if(t.hasAttribute('data-primary')&&index===0)return;
  if(t.hasAttribute('data-remove')&&t.closest('#flow-view'))return editNodes('delete',['source'+index]);
  if(!confirmReset())return;
  nodeHistory[project.branch]=[];
  const [img]=project.images.splice(index,1);
  if(t.hasAttribute('data-primary'))project.images.unshift(img);
  invalidate();display();await persist();
});
ui('#drop').onclick=()=>ui('#files').click();
ui('#files').onchange=e=>{importFiles([...e.target.files]);e.target.value=''};
let dropTarget;
function highlightDrop(target){
  if(dropTarget===target)return;
  dropTarget?.classList.remove('dragover');
  dropTarget=target;
  dropTarget?.classList.add('dragover');
}
window.addEventListener('dragover',e=>{
  if(!editing()||!e.dataTransfer.types.includes('Files'))return;
  e.preventDefault();
  if(busy||switching||ui('dialog[open]')){
    e.dataTransfer.dropEffect='none';
    return highlightDrop(null);
  }
  const single=[...e.dataTransfer.items].filter(item=>item.kind==='file').length===1;
  highlightDrop((single&&e.target.closest('[data-asset-index]'))||ui('.canvas-mode [data-node="assets"]')||ui('.editor'));
});
window.addEventListener('dragleave',e=>{
  if(!dropTarget?.contains(e.relatedTarget))highlightDrop(null);
});
window.addEventListener('drop',e=>{
  highlightDrop(null);
  if(!editing()||!e.dataTransfer.files.length)return;
  e.preventDefault();
  if(ui('dialog[open]'))return;
  const target=e.dataTransfer.files.length===1?e.target.closest('[data-asset-index]'):null;
  importFiles([...e.dataTransfer.files],target?{index:Number(target.dataset.assetIndex)}:{});
});
ui('#duration').onchange=async e=>{
  const select=e.target,seconds=Number(select.value),previous=project.duration;
  if(seconds===previous)return;
  if(!video()||busy||switching||pending()||(project.url&&!confirm('修改时长会移除当前成片，保留九张分镜和脚本。已下载的文件不受影响。确认修改？'))){
    select.value=previous;
    return;
  }
  switching=true;
  updateControls();
  const {task,url,progress,cost}=project;
  try{
    project.duration=seconds;
    resetFilm();
    await saveProject(project);
    nodeHistory[project.branch]=[];
    renderShots();
    notify('成片时长已设为 '+seconds+' 秒。');
  }catch(error){
    Object.assign(project,{duration:previous,task,url,progress,cost});
    select.value=previous;
    report(error);
  }finally{switching=false;updateControls()}
};
for(const key of fields)ui('#'+key).oninput=async e=>{
  if(!confirmReset()){e.target.value=project[key];return}
  const hadShots=project.shots.length;
  nodeHistory[project.branch]=[];
  project[key]=e.target.value;
  invalidate();
  if(hadShots)renderShots();
  updateControls();
  await persist();
};
async function run(options={}){
  if(busy||switching||!ready)return;
  const resume=pending();
  if(resume)options=project.resumeOptions||{};
  const single=options.index!==undefined;
  // Never submit a paid operation through a deleted part of the graph.
  const missingNode=project.removedNodes?.some(id=>{
    if(['assets','direction','planner'].includes(id))return true;
    if(options.planOnly)return false;
    return !single||['script','render','result'].some(prefix=>id===prefix+options.index);
  });
  if(missingNode){
    if(confirm('本次运行需要已删除的流程节点。现在补回节点和连线？补回不会调用模型，请检查后再运行。'))await editNodes('restore');
    return;
  }
  const hasScript=project.shots.length===9;
  const draft=resume?project:workingCopy(project);
  if(!resume&&hasChanges()){
    const shots=single?{[options.index]:project.edits.shots?.[options.index]}:project.edits.shots;
    const changes={brief:project.edits.brief,shots:{}};
    for(const [i,patch] of Object.entries(shots||{}))if(patch)changes.shots[i]={...patch};
    options={...options,changes,replan:options.replan||(!single&&globalChange()&&hasScript)};
  }
  if(!project.images.length||(!resume&&!draft.brief.trim())){
    const missingImage=!project.images.length;
    board.focusInput(missingImage);
    return notify(missingImage?'请上传产品主体图。':video()?'请填写脚本文本。':'请填写全局文字与版式要求。',true);
  }
  if(!resume&&single&&options.index>0&&!project.frames[0])return notify('先生成第一张，再运行其他分镜。',true);
  if(!resume&&hasScript){
    const invalid=draft.shots.findIndex((s,i)=>{
      if(single&&options.index!==i)return false;
      if(options.replan)return Object.values(options.changes?.shots[i]||{}).some(v=>!v.trim());
      return !s.art?.trim()||!s.action?.trim()||(video()&&!s.motion?.trim());
    });
    if(invalid>=0)return notify('请补全第 '+(invalid+1)+' 张脚本和提示词。',true);
  }
  const charges=[];
  if(!hasScript||options.replan)charges.push('策划 1 次');
  if(!options.planOnly){
    const missing=single?1:options.replan?9:
      Array.from({length:9},(_,i)=>!project.frames[i]||needsImage(options.changes?.shots[i])).filter(Boolean).length;
    if(missing)charges.push('生图 '+missing+' 张');
    if(video()&&!single&&!project.task)charges.push(project.duration+' 秒视频 1 条');
  }
  const changeMessage=resume?'继续原任务，新稿在下次运行时使用。':
    options.replan?'重新策划将替换现有结果，保留本次手动修改的分镜字段。':
    single&&globalChange()?'本张将参考新主脚本。全组重新策划需另行批量运行。':'';
  if(charges.length&&!confirm('本次将向公司配置的模型平台提交素材和脚本，使用公司额度。\n'+charges.join('、')+'。'+changeMessage+'\n确认运行？'))return;
  busy=true;
  nodeHistory[project.branch]=[];
  project.resumeOptions=options;
  updateControls();
  try{
    await runProject(project,(_,message)=>{
      if(message===undefined){renderShots();return}
      notify(message);renderShots();
    },options);
    notify(hasChanges()?'本次已完成，编辑的新稿可在下次运行时使用。':options.planOnly?'脚本已就绪，可编辑后继续。':single?'本张已完成。':video()?'成片已就绪，请及时下载。':'九张图片已生成。');
  }catch(error){report(error)}
  finally{busy=false;renderShots()}
}
ui('#plan').onclick=()=>run({replan:project.shots.length>0,planOnly:true});
ui('#run').onclick=()=>run();
function cardAction(e){
  const preview=e.target.closest('[data-preview]');
  if(preview)return gallery.show(Number(preview.dataset.preview));
  const button=e.target.closest('[data-index]');
  if(!button||button.disabled)return;
  if(shotDialog.open){
    shotDialog.onclose();
    shotDialog.onclose=null;
    shotDialog.close();
  }
  run({index:Number(button.dataset.index)});
}
ui('#shots').onclick=cardAction;
shotDialog.addEventListener('click',cardAction);
let savedBranch;
try{savedBranch=localStorage.getItem('studio-branch')}catch{}
enter(savedBranch==='photo'?'photo':'video').catch(enterError);

