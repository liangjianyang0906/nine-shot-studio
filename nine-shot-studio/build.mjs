import {readFileSync,writeFileSync,readdirSync,mkdirSync,copyFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
process.chdir(fileURLToPath(new URL(".",import.meta.url)));
const text=file=>readFileSync(file,"utf8");
const pages={html:"index.html",studio:"studio.js",jobs:"jobs.js",viewer:"viewer.js",workflow:"workflow.js",style:"style.css",studioStyle:"studio.css",board:"board.js",boardStyle:"board.css",referenceUI:"reference.js",referenceStyle:"reference.css"};
for(const file of Object.values(pages))if(file.endsWith(".js"))execFileSync(process.execPath,["--check","client/"+file]);
const ui=Object.entries(pages).map(([name,file])=>"const "+name+"="+JSON.stringify(text("client/"+file))+";").join("\n");
mkdirSync("dist/server",{recursive:true});
mkdirSync("dist/client",{recursive:true});
for(const file of readdirSync("client")){
  if(/^(?:wordmark\.png|(?:ref|shot)-[0-9]\.webp|scandihome\.mp4)$/.test(file)){
    copyFileSync("client/"+file,"dist/client/"+file);
  }
}
const gateway=text("backend/gateway.mjs").replace("export async function generate","async function generate");
const worker=text("backend/index.mjs").replace(/^import .*;$/gm,"");
const bundle=[ui,gateway,worker].join("\n");
const version=createHash("sha256").update(bundle).digest("hex").slice(0,8);
writeFileSync("dist/server/index.js",bundle.replaceAll("__VERSION__",version));
execFileSync(process.execPath,["--check","dist/server/index.js"]);
console.log("Worker 与工作流素材已构建");
