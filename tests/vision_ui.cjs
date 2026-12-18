"use strict";
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const path=require("node:path"),fs=require("node:fs");
(async()=>{
  const browser=await chromium.launch({channel:"chrome",headless:true});
  try {
    const p=await browser.newPage({viewport:{width:1440,height:980}});
    p.setDefaultTimeout(6000);
    p.on("pageerror",e=>{console.error(e);process.exitCode=1;});
    await p.goto(require("url").pathToFileURL(path.resolve("host/index.html")).href);
    await p.click("#nav-vision");
    assert(await p.isDisabled("#filmCapture"));
    const file=process.argv[2] || {
      name:"grid.png",mimeType:"image/png",
      buffer:Buffer.from(await p.evaluate(()=>{
        const c=document.createElement("canvas");
        c.width=800;c.height=600;
        const ctx=c.getContext("2d");
        ctx.fillStyle="#ccc";ctx.fillRect(0,0,800,600);
        ctx.fillStyle="#222";
        for(let a=10;a<800;a+=12) {
          ctx.fillRect(a,0,1,600);ctx.fillRect(0,a,800,1);
        }
        return c.toDataURL().split(",")[1];
      }),"base64")
    };
    await p.setInputFiles("#filmFile",file);
    await p.waitForSelector("#filmMetrics dd");
    console.log(await p.innerText("#filmMetrics"));
    assert(await p.isDisabled("#filmExport"));
    const c=p.locator("#filmCanvas");
    const r=await c.boundingBox();
    const click=(x,y)=>p.mouse.click(r.x+r.width*x,r.y+r.height*y);
    await click(.5,.3);
    assert(await p.isEnabled("#filmExport"));
    const [download]=await Promise.all([p.waitForEvent("download"),p.click("#filmExport")]);
    const csv=fs.readFileSync(await download.path(),"utf8");
    assert(csv.includes("\n0,0,0,0,"));
    if(process.argv[2]) {
      await download.saveAs("build/film-example.csv");
      await p.screenshot({path:"build/film-screen.png"});
      await c.screenshot({path:"build/film-preview.png"});
    }
    await p.mouse.move(r.x+r.width*.15,r.y+r.height*.04);
    await p.mouse.down();
    await p.mouse.move(r.x+r.width*.75,r.y+r.height*.45);
    await p.mouse.up();
    assert(await p.isDisabled("#filmExport"));
    await p.waitForSelector("#filmMetrics dd");
    await p.click("#filmReset");
    await p.setViewportSize({width:390,height:844});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    console.log("PASS import, origin, CSV, drag ROI, reset, mobile width");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
