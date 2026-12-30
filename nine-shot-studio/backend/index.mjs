import {generate} from "./gateway.mjs";
import {html,studio,jobs,viewer,workflow,style,studioStyle,board,boardStyle,referenceUI,referenceStyle} from "client-source";

const pages = {
  "/": [html,"text/html"],
  "/studio": [html,"text/html"],
  "/studio/": [html,"text/html"],
  "/studio.js":[studio,"text/javascript"],
  "/board.js":[board,"text/javascript"],
  "/reference.js":[referenceUI,"text/javascript"],
  "/reference.css":[referenceStyle,"text/css"],
  "/board.css":[boardStyle,"text/css"],
  "/jobs.js":[jobs,"text/javascript"],
  "/viewer.js":[viewer,"text/javascript"],
  "/workflow.js":[workflow,"text/javascript"],
  "/style.css":[style,"text/css"],
  "/studio.css":[studioStyle,"text/css"]
};
const actions = new Set(["reference","plan","frame","film","status"]);
const limit=12*1024*1024;
const noCache={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const json=(data,status=200)=>Response.json(data,{status,headers:noCache});
const fail=(error,status=400,retryable=false)=>json({error,retryable},status);
const busy=()=>fail("此请求正在处理或回执待确认，稍后点继续查询。",409);

async function execute(request,env,action) {
  if(!env.PEBOZ_KEY || !env.MUSE_KEY || !env.BUCKET) return fail("服务正在配置，请稍后刷新。",503,true);
  const length=Number(request.headers.get('content-length'));
  if(!request.headers.get("content-type")?.startsWith("application/json") || !length || length>limit)
    return fail("请压缩素材后重试。",413,true);
  const body=await request.json().catch(()=>null);
  if(!body || typeof body!=="object" || Array.isArray(body))return fail("请求内容无效。",400,true);
  if(action==="status")return json(await generate(action,body,env));
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.requestId))return fail("请刷新工作流。",400,true);

  // Claim the operation before contacting either paid provider. A retry must use
  // the same high-entropy ID to recover a response lost during a refresh.
  const key="receipts/"+action+"/"+body.requestId;
  const bucket=env.BUCKET;
  const reserved=await bucket.put(key,"",{onlyIf:{etagDoesNotMatch:"*"}});
  if(!reserved){
    const existing=await bucket.get(key);
    if(!existing?.size)return busy();
    return new Response(existing.body,{headers:{...noCache,"Content-Type":"application/json"}});
  }
  try {
    const data=await generate(action,body,env);
    const result=JSON.stringify(data);
    await bucket.put(key,result);
    return new Response(result,{headers:{...noCache,"Content-Type":"application/json"}});
  } catch(e) {
    if(e.retryable===true) {
      await bucket.delete(key);
      return fail(safeError(e),400,true);
    }
    return fail(safeError(e),502);
  }
}
function safeError(error) {
  const msg=String(error?.message||"");
  return /[\u4e00-\u9fff]/.test(msg)&&!/(sk-|https?:|bearer|data:)/i.test(msg)?msg.slice(0,160):"生成服务暂时无法返回结果，请稍后继续查询。";
}
export default {
  async fetch(request,env) {
    const {pathname,origin}=new URL(request.url);
    const page=pages[pathname];
    if(request.method==="GET"&&page)return new Response(page[0],{headers:{...noCache,"Content-Type":page[1]+"; charset=utf-8"}});
    if(pathname==="/api/ready")return json({version:"__VERSION__",configured:!!(env.PEBOZ_KEY&&env.MUSE_KEY),receipts:!!env.BUCKET});
    if(!pathname.startsWith("/api/"))return env.ASSETS?.fetch(request)??new Response("Not found",{status:404});
    const action=pathname.slice(5);
    if(request.method!=="POST"||!actions.has(action))return fail("请求无效",404);
    const source=request.headers.get("origin");
    if(source&&source!==origin)return fail("请从工作台发起操作",403,true);
    try{return await execute(request,env,action)}
    catch(e){return fail(safeError(e),502)}
  }
};
