import {request,saveProject,toJpeg} from './jobs.js';

// Seek the local media only. No video file, sound or product asset is sent
// to the analysis endpoint, only the stills that appear in the preview.
function waitForMedia(video,event,signal){
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{
      clearTimeout(timer);
      video.removeEventListener(event,ok);
      video.removeEventListener('error',failed);
      signal.removeEventListener('abort',failed);
    };
    const ok=()=>{cleanup();resolve()};
    const failed=()=>{cleanup();reject(Error('无法读取这段视频，请换用浏览器可播放的 MP4 或 WebM。'))};
    const timer=setTimeout(failed,15000);
    video.addEventListener(event,ok);
    video.addEventListener('error',failed);
    signal.addEventListener('abort',failed);
  });
}
function snapshot(media,edge,quality){
  const w=media.videoWidth||media.naturalWidth,h=media.videoHeight||media.naturalHeight;
  const canvas=document.createElement('canvas'),scale=Math.min(1,edge/Math.max(w,h));
  canvas.width=Math.max(1,Math.round(w*scale));
  canvas.height=Math.max(1,Math.round(h*scale));
  canvas.getContext('2d').drawImage(media,0,0,canvas.width,canvas.height);
  const image=canvas.toDataURL('image/jpeg',quality);
  if(!image.startsWith('data:image/jpeg;'))throw Error('画面读取失败，请更换素材。');
  return image;
}
async function sampleVideo(file,signal,progress){
  const video=document.createElement('video'),url=URL.createObjectURL(file);
  video.preload='auto';video.muted=true;video.playsInline=true;
  try{
    const loaded=waitForMedia(video,'loadeddata',signal);
    video.src=url;
    await loaded;
    // Browser recordings can omit the duration until the first seek.
    if(!Number.isFinite(video.duration)){
      const end=waitForMedia(video,'seeked',signal);
      video.currentTime=1e8;
      await end;
    }
    const seconds=Number.isFinite(video.duration)?video.duration:video.currentTime;
    if(!video.videoWidth||!video.videoHeight||!Number.isFinite(seconds)||seconds<=0)throw Error('未找到可读取的视频画面。');
    const count=Math.min(9,Math.max(1,Math.ceil(seconds*2)));
    const images=[],times=[];
    for(let i=0;i<count;i++){
      const at=seconds*(i+.5)/count;
      const seek=waitForMedia(video,'seeked',signal);
      video.currentTime=at;
      await seek;
      const frame=snapshot(video,1280,.86);
      images.push(frame.length<1040*1024?frame:snapshot(video,960,.77));
      times.push(at);
      progress('正在本机抽帧 · '+(i+1)+' / '+count);
    }
    return {kind:'video',images,times,seconds};
  }finally{
    video.removeAttribute('src');video.load();URL.revokeObjectURL(url);
  }
}
async function thumbnails(images){
  const result=[];
  for(const url of images){
    const img=new Image();img.src=url;await img.decode();
    result.push(snapshot(img,480,.8));
  }
  return result;
}

export function setupReference({getProject,ready,apply,saveText}){
  const el=id=>document.getElementById('reference-'+id);
  const dialog=el('dialog'),drop=el('drop'),file=el('file'),result=el('result');
  const options=[...el('options').querySelectorAll('input')];
  const running=new Set();
  let item,reader,mode='prompt',owner;
  const chosen=()=>options.filter(option=>option.checked);
  const variant=()=>mode==='prompt'?'prompt':chosen().map(o=>o.value).join('-');
  const waiting=()=>!!item?.payload?.requestId&&!item.result;
  const context=p=>p.brand+' · '+p.platform+' · '+p.ratio+
    (p.branch==='video'?' · 九镜视频 '+p.duration+' 秒':' · 批量图片');
  function status(message,error=false){
    el('status').textContent=message;
    el('status').classList.toggle('error',error);
  }
  function controls(){
    const busy=!!reader||running.has(item);
    for(const id of ['drop','change','file','clear'])el(id).disabled=busy;
    const analyze=el('analyze');
    analyze.disabled=busy||!item||!!item.result||!ready();
    analyze.textContent=running.has(item)?'ASTRA 分析中…':item?.result?'分析完成':waiting()?'继续查询':'开始反推';
    const disabled=busy||!item?.result||!result.value.trim();
    el('apply').disabled=el('copy').disabled=disabled;
    el('count').textContent=result.value.length+' / '+result.maxLength;
  }
  function showMode(next){
    mode=next;
    const style=mode==='style';
    el('prompt').setAttribute('aria-pressed',String(!style));
    el('style').setAttribute('aria-pressed',String(style));
    el('options').hidden=!style;
    const data=item?.result;
    result.disabled=!data||!variant();
    result.value=!data?'':item.edits?.[variant()]??(style?
      chosen().map(o=>o.parentElement.textContent.trim()+' · '+data[o.value]).join('\n'):data.prompt);
    result.placeholder=style&&!chosen().length?'请至少选择一项要借鉴的视觉要素。':
      style?'选择要借鉴的要素，分析后可自由编辑，切换选项不会重复扣费。':'载入参考图或视频，点击「开始反推」获取可编辑的提示词。';
    controls();
  }
  function showMedia(){
    const data=item?.payload,view=el('view'),frames=el('frames');
    el('context').textContent=context(data?.branch?data:owner);
    frames.replaceChildren();
    el('empty').hidden=!!data;
    el('change').hidden=el('clear').hidden=view.hidden=!data;
    frames.hidden=data?.kind!=='video';
    if(!data){
      view.removeAttribute('src');
      el('source').textContent='仅用于分析，不占用 20 张产品素材名额';
    }else{
      const video=data.kind==='video';
      el('source').textContent=(video?data.seconds.toFixed(1)+' 秒 · '+data.images.length+' 帧 · ':'')+item.name;
      view.src=data.images[0];
      if(video)data.images.forEach((src,i)=>{
        const b=document.createElement('button'),img=new Image();
        img.src=src;img.alt='参考帧 '+(i+1);
        b.title=data.times[i].toFixed(2)+' 秒';
        b.setAttribute('aria-pressed',String(i===0));
        b.append(img);
        b.onclick=()=>{
          view.src=src;
          for(const n of frames.children)n.setAttribute('aria-pressed',String(n===b));
        };
        frames.append(b);
      });
    }
    showMode(mode);
  }
  function clearAllowed(){
    return !waiting()||confirm('此分析可能已扣费。移除后将无法继续查询原回执，确认移除？');
  }
  async function load(files){
    if(reader||running.has(item)||!files.length)return;
    if(files.length!==1)return status('每次请载入一张图片或一段视频。',true);
    if(!clearAllowed())return;
    const f=files[0],video=f.type.startsWith('video/')||/\.(mp4|m4v|mov|webm)$/i.test(f.name);
    if(!video&&!/^image\/(png|jpeg|avif|webp)$/.test(f.type))return status('请使用 JPG、PNG、WebP、AVIF 或视频文件。',true);
    const controller=reader=new AbortController();
    controls();status(video?'正在本机读取视频…':'正在读取参考图片…');
    try{
      const media=video?await sampleVideo(f,controller.signal,status):{kind:'image',images:[await toJpeg(f)],times:[]};
      if(controller.signal.aborted)return;
      item={name:f.name,payload:media};
      showMedia();
      status(ready()?'画面已就绪。确认分析后调用一次 GPT-6.3 ASTRA。':'生成服务未连接，请刷新工作台。',!ready());
    }catch(error){if(!controller.signal.aborted)status(error.message,true)}
    finally{if(controller===reader){reader=null;controls()}}
  }
  el('open').onclick=()=>{
    owner=getProject();
    item=owner.reference;
    mode='prompt';
    options.forEach(o=>o.checked=true);
    el('apply').textContent=owner.branch==='video'?'追加到脚本':'追加到全局要求';
    showMedia();
    status(running.has(item)?'正在分析参考画面…':waiting()?'上次尚未取回结果，请继续查询。':
      item?.result&&context(item.payload)!==context(owner)?'上次分析使用了不同的工作流设置，请核对后再追加，或重新载入参考。':
      item?.result?'已载入上次分析，切换方式无需再次调用模型。':'仅在确认分析后使用公司额度。');
    dialog.showModal();
  };
  el('close').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    reader?.abort();reader=null;
    if(item?.result&&item===owner.reference&&owner===getProject()&&item.edits)saveText();
  };
  el('clear').onclick=()=>{
    if(!clearAllowed())return;
    if(owner.reference){delete owner.reference;saveText()}
    item=null;showMedia();status('已移除参考，脚本文字保持不变。');
  };
  drop.onclick=el('change').onclick=()=>file.click();
  file.onchange=()=>{load([...file.files]);file.value=''};
  dialog.ondragover=e=>{
    e.preventDefault();e.stopPropagation();
    e.dataTransfer.dropEffect=drop.disabled?'none':'copy';
    drop.classList.toggle('dragover',!drop.disabled);
  };
  dialog.ondragleave=e=>{if(!dialog.contains(e.relatedTarget))drop.classList.remove('dragover')};
  dialog.ondrop=e=>{
    e.preventDefault();e.stopPropagation();drop.classList.remove('dragover');
    load([...e.dataTransfer.files]);
  };
  el('prompt').onclick=()=>showMode('prompt');
  el('style').onclick=()=>showMode('style');
  el('options').onchange=()=>showMode(mode);
  result.oninput=()=>{
    (item.edits??={})[variant()]=result.value;
    controls();
  };
  el('analyze').onclick=async()=>{
    if(!item||item.result||running.has(item)||reader||!ready())return;
    const p=owner,source=item,media=item.payload;
    const info=media.kind==='video'?media.images.length+' 张按时间抽取的视频帧':'1 张参考图片';
    if(!waiting()){
      if(!confirm('将向 GPT-6.3 ASTRA 提交'+info+'以及品牌和画面设置，使用公司额度分析 1 次。不会生成图片或视频。确认继续？'))return;
      const {branch,brand,ratio,platform,duration}=p;
      Object.assign(media,{branch,brand,ratio,platform,requestId:crypto.randomUUID()});
      if(branch==='video')media.duration=duration;
    }
    running.add(source);controls();status('正在分析参考画面，可关闭窗口稍后查看。');
    try{
      p.reference=source;
      await saveProject(p);
      const data=await request('reference',media);
      if(!['prompt',...options.map(o=>o.value)].every(k=>typeof data?.[k]==='string'&&data[k].trim()))throw Error('反推结果不完整，请核对原任务。');
      source.result=data;
      // Keep compact previews only once the original request no longer needs to be retried.
      const images=await thumbnails(media.images).catch(()=>media.images);
      source.payload={...media,images};
      await saveProject(p);
      if(item===source){showMode(mode);status('分析完成，可切换风格选项或直接编辑。')}
    }catch(error){
      if(error.retryable&&!source.result){delete media.requestId;await saveProject(p).catch(()=>{})}
      if(item===source){
        if(source.result)showMode(mode);
        status(error.message+(waiting()?'。请点「继续查询」取回原结果，避免重复提交。':''),true);
      }
    }finally{running.delete(source);controls()}
  };
  el('copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(result.value);status('已复制提示词。')}
    catch{result.focus();result.select();status('文字已选中，请按 Ctrl+C 复制。')}
  };
  el('apply').onclick=()=>{
    try{
      const mark=mode==='prompt'?'【参考反推】':'【参考风格】';
      apply(mark+'\n'+result.value.trim());
      dialog.close();
    }catch(error){status(error.message,true)}
  };
}
