// In-memory serial port only. No motion frames or parameter updates are allowed.
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const Survey=require("../host/survey.js");
(async()=>{
  const browser=await chromium.launch({channel:"chrome",headless:true});
  try {
    const p=await browser.newPage({viewport:{width:1280,height:860}});
    p.setDefaultTimeout(4000);
    p.on("pageerror",e=>{console.error(e);process.exitCode=1;});
    await p.goto(require("url").pathToFileURL(require("path").resolve("host/index.html")).href);
    await p.evaluate(()=>{
      window.sent=[];
      window.ids=[0,1,2,16,17,18,240,241];
      window.sourceId=1;
      let rx;
      Object.defineProperty(navigator,"serial",{value:{requestPort:async()=>({
        open:async()=>{},close:async()=>{},
        readable:new ReadableStream({start(c){rx=c;}}),
        writable:new WritableStream({async write(data){
          const id=data[1];
          sent.push(id);
          let body;
          if(id===1) body=[1,1,0,0,0,0,0,0,0,0,...ids];
          else if(id===17) {
            body=new Uint8Array(34);
            const dv=new DataView(body.buffer);
            body.set([1,sourceId]);
            [12.5,-6,200,1000,22,10,0.001].forEach((v,i)=>dv.setFloat32(2+4*i,v,true));
            dv.setUint32(30,Grid.crc(body.slice(0,30)),true);
          } else if(id===2) body=[0,128,0,128];
          else throw Error("unexpected command");
          rx.enqueue(pack(id,body,false));
          await new Promise(resolve=>setTimeout(resolve,10));
        }})
      })}});
    });
    await p.click("#connect");
    await p.waitForFunction(()=>!document.getElementById("tryPoint").disabled);
    assert(await p.isDisabled("#send"));
    await p.click("#center");
    await p.click("#tryPoint");
    await p.waitForSelector("#words");
    assert.match(await p.textContent("#words"),/WX 32768 .*WY 32768/);
    await p.fill("#x","10");
    assert(await p.isHidden("#words"));
    await p.click("#nav-parameters");
    assert.equal(await p.locator("#capabilities .available").count(),8);
    assert.equal(await p.inputValue("#pramX"),"12.5");
    await p.fill("#pramHalf","400");
    assert(await p.isDisabled("#saveParams"));
    await p.fill("#pramHalf","290");
    assert(await p.isEnabled("#saveParams"));
    await p.click("#undoParams");
    assert.equal(await p.inputValue("#pramHalf"),"200");
    await p.screenshot({path:"build/parameters.png",fullPage:true});
    await p.evaluate(()=>window.sourceId=2);
    await p.click("#readParams");
    await p.waitForFunction(()=>document.getElementById("paramSource").textContent.includes("不可用"));
    assert(await p.isDisabled("#pramX"));
    await p.click("#nav-survey");
    const csv=Survey.template().split("\r\n").map((s,i)=>{
      const [,x,y]=s.split(",").map(Number);
      return i?s.slice(0,-1)+[x*1.002,y*0.999].join(","):s;
    }).join("\n");
    const file=text=>({name:"table.csv",mimeType:"text/csv",buffer:Buffer.from(text)});
    await p.setInputFiles("#sampleFile",file(csv));
    await p.waitForSelector("#fitResults");
    await p.setInputFiles("#checkFile",file(Survey.checkHeader+"\n1,0,0,0.09,0\n2,1,1,1,1.12"));
    await p.waitForSelector("#checkState.error");
    await p.screenshot({path:"build/survey.png",fullPage:true});
    await p.click("#useFit");
    await p.waitForSelector("#gridMap");
    assert(await p.isDisabled("#gridSend"));
    assert.match(await p.textContent("#gridScale"),/µrad/);
    assert.deepEqual(await p.evaluate(()=>sent),[1,17,2,17]);
    await p.evaluate(()=>window.sourceId=1);
    await p.click("#nav-console");
    await p.click("#sync");
    await p.click("#nav-grid");
    await p.waitForFunction(()=>document.getElementById("gridLink").textContent.includes("禁止更新") && !document.getElementById("gridLink").textContent.includes("FlashDB"));
    assert(await p.isDisabled("#gridSend"));
    await p.evaluate(()=>window.ids=[0,1,240]);
    await p.click("#nav-console");
    await p.click("#sync");
    await p.waitForFunction(()=>document.querySelectorAll("#list button").length===3);
    await p.click("#nav-move");
    assert(await p.isDisabled("#tryPoint"));
    await p.click("#nav-parameters");
    assert(await p.isDisabled("#readParams"));
    assert(await p.isDisabled("#saveParams"));
    for(const id of ["parameters","survey","move","console","grid"]) {
      await p.setViewportSize({width:390,height:844});
      await p.click("#nav-"+id);
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),id);
    }
    console.log("PASS capability sync, preview, parameter controls, offline table, residuals, restricted firmware and mobile widths");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
