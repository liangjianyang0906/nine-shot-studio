// Each branch has an active draft and may also have saved drafts with pending receipts.
const count = 9;
export const MAX_IMAGES = 20;
const writes = new WeakMap();
const active = new Set();
let database;

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('scandihome-studio', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('projects');
        request.result.createObjectStore('versions');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(Error('无法打开本机项目，请允许浏览器存储数据'));
    });
  }
  return database;
}

export async function loadProject(branch) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('projects').objectStore('projects').get(branch);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(Error('无法读取本机项目，请刷新重试'));
  });
}

async function persist(project, backup) {
  const db = await openDatabase();
  const { branch, revision = 0 } = project;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['versions', 'projects'], 'readwrite');
    const versions = tx.objectStore('versions');
    const current = versions.get(branch);
    tx.onabort = () => reject(Error('项目未保存，请检查浏览器剩余存储空间'));
    current.onsuccess = () => {
      if ((current.result ?? 0) !== revision) {
        reject(Error('另一个标签页已更新项目，请刷新后继续'));
        tx.abort();
        return;
      }
      const drafts = tx.objectStore('projects');
      // Archive the previous draft and activate the new one atomically. A quota
      // error or another tab writing first must never cost us a paid receipt.
      if (backup) drafts.put(backup.draft, backup.key);
      versions.put(revision + 1, branch);
      drafts.put({ ...project, revision: revision + 1 }, branch);
    };
    tx.oncomplete = () => {
      project.revision = revision + 1;
      resolve(project);
    };
  });
}

export function saveProject(project) {
  // A pair of frame workers may finish in the same tick.
  const previous = writes.get(project) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => persist(project));
  writes.set(project, next);
  return next;
}

export async function exchangeDraft(current, next, key = current.branch + ':saved:' + crypto.randomUUID()) {
  if (!next || next.branch !== current.branch || !key.startsWith(current.branch + ':saved:')) {
    throw Error('未找到对应草稿，原项目已保留');
  }
  const {otherDrafts = [], ...draft} = current;
  const waiting = Object.keys(draft.pending || {}).length > 0 || !!(draft.task && !draft.url);
  const entry = {key, waiting, count: draft.images.length, savedAt: Date.now()};
  return persist({
    ...next, revision: current.revision,
    otherDrafts: [entry, ...otherDrafts.filter(item => item.key !== key)]
  }, {key, draft});
}

export async function toJpeg(file, maxChars = 1040 * 1024) {
  const fromBlob = file instanceof Blob;
  if (!fromBlob && !/^data:image\/(png|jpeg|webp|avif);base64,/.test(file)) {
    throw Error('请选择可读取的图片');
  }
  const img = new Image();
  img.src = fromBlob ? URL.createObjectURL(file) : file;
  try {
    await img.decode();
  } catch {
    throw Error('图片无法解码，请换用 JPG、PNG 或 WebP');
  } finally {
    if (fromBlob) URL.revokeObjectURL(img.src);
  }
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const longest = Math.max(img.naturalWidth, img.naturalHeight);
  for (const edge of [1920, 1440, 1080, 800, 640]) {
    const scale = Math.min(1, edge / longest);
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [.93, .84, .75]) {
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (jpeg.startsWith('data:image/jpeg;') && jpeg.length < maxChars) return jpeg;
    }
  }
  throw Error('图片过大，请减小尺寸再试');
}

// Fit all inputs into the 12 MiB planning request. Never rewrite the draft or subject.
async function planningImages(images) {
  const budget = 11.5 * 1024 * 1024;
  if (images.reduce((sum, image) => sum + image.length, 0) <= budget) return images;
  const limit = Math.floor((budget - images[0].length) / (images.length - 1));
  const copies = images.slice();
  for (let i = 1; i < copies.length; i++) {
    if (copies[i].length > limit) copies[i] = await toJpeg(images[i], limit);
  }
  return copies;
}

// Keep the original edit request size (subject + 9 references + optional video anchor).
// A stable window per shot covers every reference and is identical on retries.
function frameImages(images, index) {
  if (images.length <= 10) return images;
  const n = images.length - 1, start = Math.floor(index * n / count);
  return [images[0], ...Array.from({length: 9}, (_, i) => images[1 + (start + i) % n])];
}

export async function request(action, input) {
  const body = JSON.stringify(input);
  if (new Blob([body]).size > 12 * 1024 * 1024) {
    throw Object.assign(Error('本次素材超过 12 MiB，请减少参考图'), { retryable: true });
  }
  const control = new AbortController();
  const timeout = setTimeout(() => control.abort(), action === 'status' ? 35000 : 600000);
  try {
    const response = await fetch('/api/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body, signal: control.signal, redirect: 'error', cache: 'no-store'
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || result.error) {
      const message = typeof result?.error === 'string' ? result.error : '服务未返回有效结果，请稍后续跑';
      throw Object.assign(Error(message), { retryable: result?.retryable === true });
    }
    return result;
  } catch (error) {
    if (control.signal.aborted || error instanceof TypeError) {
      throw Error('连接中断，请使用原项目续跑以查询结果');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function clearFilm(p) {
  delete p.task;
  delete p.url;
  delete p.cost;
  p.progress = 0;
}

// Draft text is deliberately separate from the submitted job and its receipts.
export function workingCopy(p) {
  const edits=p.edits;
  if(!edits)return p;
  return {...p,brief:edits.brief??p.brief,shots:p.shots.map((s,i)=>({...s,...edits.shots?.[i]}))};
}

export const needsImage=patch=>!!patch&&('action' in patch||'art' in patch);

// Apply only the version approved in the cost dialog. Later typing stays in the draft.
function commitEdits(p,changes,replan){
  if(!changes)return;
  if(replan&&changes.brief!==undefined){
    p.brief=changes.brief;
    if(p.edits?.brief===changes.brief)delete p.edits.brief;
  }
  for(const [i,patch] of Object.entries(changes.shots||{})){
    Object.assign(p.shots[i],patch);
    if(!replan&&needsImage(patch))p.frames[i]=null;
    clearFilm(p);
    const current=p.edits?.shots?.[i];
    if(!current)continue;
    for(const key of Object.keys(patch))if(current[key]===patch[key])delete current[key];
    if(!Object.keys(current).length)delete p.edits.shots[i];
  }
}

async function execute(p, onUpdate, options) {
  const { branch, brand, ratio, platform, images } = p;
  const brief=options.changes?.brief??p.brief;
  const base = { branch, brand, brief, ratio, platform };
  if(branch==='video')base.duration=p.duration??18;
  const update = message => onUpdate(p, message);
  const single = options.index !== undefined;
  p.pending ??= {};
  p.shots ??= [];
  p.frames ??= [];

  async function submit(key, action, params, apply) {
    // Persist before every paid request. Reuse the same ID after refresh or a lost response.
    const requestId = p.pending[key] ??= crypto.randomUUID();
    onUpdate(p);
    await saveProject(p);
    try {
      const result = await request(action, { ...base, ...params, requestId });
      await apply(result);
    } catch (error) {
      if (error.retryable) {
        delete p.pending[key];
        await saveProject(p);
      }
      throw error;
    }
    delete p.pending[key];
    await saveProject(p);
  }

  if (p.task && !p.url) return followFilm(p, update);
  if (p.pending.film && (single || options.replan || options.planOnly)) {
    throw Error('视频已提交，请先续查原任务');
  }
  if (!images?.length || images.length > MAX_IMAGES) throw Error('请添加 1 至 ' + MAX_IMAGES + ' 张素材，第一张为产品主体');
  if (single && (!Number.isInteger(options.index) || !p.shots[options.index] || options.index >= count)) {
    throw Error('请先生成九条脚本，再选择单镜');
  }
  if (p.shots.length !== count || options.replan || p.pending.plan) {
    if (Object.keys(p.pending).some(key => key !== 'plan')) throw Error('请先续查未完成的生图任务');
    if (!brief?.trim()) throw Error('请填写脚本或创意要求');
    update('正在分析素材并策划九条脚本');
    await submit('plan', 'plan', { images: await planningImages(images) }, ({ shots }) => {
      if (!Array.isArray(shots) || shots.length !== count || shots.some(s => !s?.title || !s.art)) {
        throw Error('策划结果缺少完整的九条脚本');
      }
      p.shots = shots;
      p.frames = Array(count).fill(null);
      clearFilm(p);
      commitEdits(p,options.changes,true);
      // Any subsequent recovery starts from the frames, never another plan.
      p.resumeOptions={planOnly:!!options.planOnly};
    });
  }else if(!Object.keys(p.pending).length){
    commitEdits(p,options.changes,false);
  }
  if (options.planOnly) {
    update('九条脚本已就绪');
    return p;
  }

  let anchor;
  async function frame(index) {
    const label = '第 ' + (index + 1) + ' 张';
    update(label + '生成中');
    const params = { images: frameImages(images, index), index, shot: p.shots[index], anchor };
    try {
      await submit('frame' + index, 'frame', params, async ({ image }) => {
        if (!/^data:image\/(jpeg|png|webp|avif);base64,/.test(image)) throw Error('未收到可用的分镜图');
        p.frames[index] = await toJpeg(image);
        clearFilm(p);
      });
    } catch (error) {
      throw Error(label + ' · ' + error.message);
    }
    update('已生成 ' + p.frames.filter(Boolean).length + ' / 9 张');
  }

  if (!p.frames[0] || p.pending.frame0 || options.index === 0) {
    if (single && options.index !== 0) throw Error('请先生成首镜');
    await frame(0);
  }
  if (branch === 'video') anchor = p.frames[0];
  if (single) {
    if (options.index !== 0) await frame(options.index);
    return p;
  }
  const missing = p.shots.map((_, i) => i).filter(i => !p.frames[i] || p.pending['frame' + i]);
  for (let i = 0; i < missing.length; i += 2) {
    const pair = await Promise.allSettled(missing.slice(i, i + 2).map(frame));
    const failed = pair.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
  if (branch === 'photo' || p.url) {
    update(p.url ? '成片已就绪' : '九张图片已完成');
    return p;
  }
  update('九张分镜已完成，正在提交成片');
  await submit('film', 'film', { images: p.frames, shots: p.shots }, ({ task }) => {
    if (typeof task !== 'string' || !task) throw Error('视频回执缺失，请稍后续查');
    p.task = task;
    p.progress = 0;
  });
  return followFilm(p, update);
}

async function followFilm(p, update) {
  const until = Date.now() + 30 * 60 * 1000;
  while (Date.now() < until) {
    const result = await request('status', { task: p.task, requestId: crypto.randomUUID() });
    if (result.state === 'failed') {
      clearFilm(p);
      await saveProject(p);
      throw Error('视频生成失败，已保留全部分镜');
    }
    if (result.state === 'done') {
      if (!/^https:\/\//.test(result.url)) throw Error('视频地址暂不可用，请稍后续查');
      p.url = result.url;
      p.cost = result.cost;
      p.progress = 100;
      await saveProject(p);
      update('成片已就绪');
      return p;
    }
    const progress = Math.max(0, Math.min(99, Number(result.progress) || 0));
    if (progress !== p.progress) {
      p.progress = progress;
      await saveProject(p);
    }
    update(progress ? '视频生成中 · ' + progress + '%' : '视频排队中');
    await new Promise(resolve => setTimeout(resolve, 5000));
  }
  throw Error('视频仍在生成，任务已保存，请稍后续查');
}

export async function runProject(project, onUpdate = () => {}, options = {}) {
  const key = 'scandihome-' + project.branch;
  if (active.has(key)) throw Error('该流程正在运行');
  active.add(key);
  try {
    if (!navigator.locks) return await execute(project, onUpdate, options);
    return await navigator.locks.request(key, { ifAvailable: true }, lock => {
      if (!lock) throw Error('此流程已在其他标签页运行');
      return execute(project, onUpdate, options);
    });
  } finally {
    active.delete(key);
  }
}
