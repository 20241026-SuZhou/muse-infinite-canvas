const isLocal = location.protocol === "http:" && location.hostname === "127.0.0.1";
const assetUrls = new Map();
const storeName = "muse-public-canvas-materials";
let database;
let capabilities = {};
let assetRequest;
const viewEditor = document.createElement("dialog");
viewEditor.className = "studio";
document.body.append(viewEditor);
const renderBaseNodes = drawNodes;
const showBasePanel = showPanel;
const loadDefaults=()=>{project.versions??={};project.product.gallery??=[];project.product.images??={};};
loadDefaults();
function db(){
  return database??=new Promise((resolve,reject)=>{
    const request=indexedDB.open(storeName,1);
    request.onupgradeneeded=()=>request.result.createObjectStore("files");
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function dbRequest(mode,action){
  const connection=await db();
  return new Promise((resolve,reject)=>{
    const tx=connection.transaction("files",mode);
    const result=action(tx.objectStore("files"));
    tx.oncomplete=()=>resolve(result?.result);
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error);
  });
}
async function keepFile(file){
  const key=crypto.randomUUID();
  await dbRequest("readwrite",s=>s.put(file,key));
  assetUrls.set(key,URL.createObjectURL(file));
  return {key,name:file.name,kind:file.type.startsWith("video/")?"video":"image"};
}
async function blobFor(asset){
  if(!asset)return null;
  if(typeof asset==="object"&&asset.key){
    const blob=await dbRequest("readonly",s=>s.get(asset.key));
    if(!blob)throw new Error("缺少素材 "+asset.name+"。请重新导入或使用带素材的项目备份。");
    return blob;
  }
  const uri=typeof asset==="string"?asset:asset.url;
  if(!uri)return null;
  const response=await fetch(uri);
  if(!response.ok)throw new Error("素材无法读取。");
  return response.blob();
}
function assetUrl(asset){
  if(!asset)return "";
  if(typeof asset==="string")return asset;
  if(!asset.key)return asset.url||"";
  if(!assetUrls.has(asset.key)){
    assetUrls.set(asset.key,"");
    blobFor(asset).then(blob=>{
      assetUrls.set(asset.key,URL.createObjectURL(blob));
      drawNodes();
      if(viewEditor.open)for(const image of viewEditor.querySelectorAll("[data-material]"))if(image.dataset.material===asset.key)image.src=assetUrls.get(asset.key);
    }).catch(e=>tell(e.message));
  }
  return assetUrls.get(asset.key);
}
function attachPreview(parent,asset,kind){
  const m=document.createElement(kind==="video"?"video":"img");m.src=assetUrl(asset);
  if(kind==="video"){m.controls=true;m.preload="metadata";m.playsInline=true;m.muted=true;}
  else{m.alt=asset?.name||"参考照片";m.loading="lazy";m.draggable=false;}
  if(asset?.key)m.dataset.material=asset.key;
  parent.append(m);return m;
}
mediaFor=function(n){
  if(n.type==="comparison")return "";
  if(n.type==="product")return assetUrl(project.product.gallery?.find(p=>p.main)?.asset||project.product.images.front);
  if(n.type==="identity")return assetUrl(n.assets?.face);
  return assetUrl(n.media);
};
function enableNodeVideo(video){
  if(!video)return;
  video.controls=true;
  video.playsInline=true;
  video.onclick=event=>event.stopPropagation();
}
function paintWardrobe(card,n){
  const media=document.createElement("div");media.className="wardrobe-media";
  for(const [key,label] of [["before","原版"],["after","替换后"]]){
    const figure=document.createElement("figure"),caption=document.createElement("figcaption");
    if(n.assets?.[key])attachPreview(figure,n.assets[key],"image");
    caption.textContent=label+" · "+(n[key]||"待填写");
    figure.append(caption);media.append(figure);
  }
  const sample=document.createElement("figure");sample.className="garment-source";
  if(n.assets?.cut){
    attachPreview(sample,n.assets.cut,"image");
    const caption=document.createElement("figcaption");caption.textContent="替换用上衣 · 商品参考图";
    sample.append(caption);media.append(sample);
  }
  card.querySelector("header").after(media);
}
function paintComparison(card,n){
  const media=document.createElement("div");media.className="canvas-compare";
  const labels=document.createElement("div");labels.className="compare-labels";
  for(const value of [n.leftLabel,n.rightLabel]){
    const label=document.createElement("span");label.textContent=value||"待填写";labels.append(label);
  }
  media.append(labels);
  if(n.media){
    const video=attachPreview(media,n.media,"video");
    if(n.poster)video.poster=assetUrl(n.poster);
    enableNodeVideo(video);
  }else if(project.versions.product){
    const pair=document.createElement("div");pair.className="canvas-compare-pair";
    for(const key of ["before","after"]){
      const clip=project.versions.product[key].clip;
      if(clip)enableNodeVideo(attachPreview(pair,clip,"video"));
      else pair.append(button("导入 Muse 换品视频",event=>{event.stopPropagation();compareDialog("product");}));
    }
    media.append(pair);
  }
  card.querySelector("header").after(media);
}
function humanSize(bytes){return bytes>1024**2?(bytes/1024**2).toFixed(1)+" MB":Math.round(bytes/1024)+" KB";}
function dropzone(parent,label,accept,multiple,consume){
  const zone=document.createElement("div");zone.className="dropzone";
  const file=document.createElement("input");file.type="file";file.hidden=true;file.accept=accept;file.multiple=multiple;
  const pick=button(label,()=>file.click());
  const hint=document.createElement("small");hint.textContent=multiple?"也可拖入多张图片，支持从剪贴板粘贴":"也可拖入文件";
  zone.append(pick,hint,file);
  const receive=async files=>{
    const [kind]=accept.split("/");
    const valid=[...files].filter(f=>accept.includes(",")?/^(image|video)\//.test(f.type):f.type.startsWith(kind+"/"));
    if(!valid.length){tell("请选择符合类型的素材。");return;}
    pick.disabled=true;pick.textContent="导入中…";
    try{await consume(multiple?valid:valid.slice(0,1));}
    catch(e){tell(e.message);}
    finally{file.value="";pick.disabled=false;pick.textContent=label;}
  };
  zone.ondragover=e=>{e.preventDefault();zone.classList.add("hover");};
  zone.ondragleave=()=>zone.classList.remove("hover");
  zone.ondrop=e=>{e.preventDefault();e.stopPropagation();zone.classList.remove("hover");receive(e.dataTransfer.files);};
  zone.onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();receive(e.clipboardData.files);}};
  zone.tabIndex=0;file.onchange=()=>receive(file.files);
  parent.append(zone);
}
function openStudio(title,paint){
  viewEditor.replaceChildren();
  const header=document.createElement("header");const h=document.createElement("h2");h.textContent=title;
  header.append(h,button("关闭",()=>viewEditor.close()));
  const body=document.createElement("section");viewEditor.append(header,body);
  paint(body);
  if(!viewEditor.open)viewEditor.showModal();
}
function redraw(){persist();drawNodes();showPanel();}
function nodeAssetDrop(parent,n,key,label,accept,locked=false){
  const current=key==="media"?n.media:n.assets?.[key];
  const row=document.createElement("div");row.className="asset-hint";
  row.textContent=label+" · "+(current?.name||(current?"已绑定":"未绑定"));parent.append(row);
  if(current&&(!current.kind||current.kind==="image"))attachPreview(row,current,"image");
  if(locked)return;
  dropzone(parent,"选择"+label,accept,false,async ([file])=>{
    const asset=await keepFile(file);
    if(key==="media")n.media=asset;else(n.assets??={})[key]=asset;
    redraw();tell("已绑定："+file.name);
  });
}
upload=function(parent,label,value,onChange,accept="image/*",disabled=false){
  const row=document.createElement("div");row.className="asset-hint";row.textContent=label+" · "+(value?.name||(value?"已绑定":"未绑定"));parent.append(row);
  if(value&&value.kind!=="video")attachPreview(row,value,"image");
  if(disabled)return;
  dropzone(parent,"选择"+label,accept,false,async([file])=>{
    const asset=await keepFile(file);onChange(asset,{type:file.type,name:file.name});redraw();
  });
};
function gallery(){
  loadDefaults();const product=project.product;
  openStudio("商品图库",root=>{
    dropzone(root,"批量添加商品图","image/*",true,async files=>{
      const entries=[];
      for(const file of files)entries.push({id:crypto.randomUUID(),asset:await keepFile(file),angle:"待标注",use:true,main:!product.gallery.length&&!entries.length&&!product.images.front});
      product.gallery.push(...entries);markShots();redraw();gallery();tell("已添加 "+entries.length+" 张图。");
    });
    const summary=document.createElement("p");summary.className="muted";root.append(summary);
    const grid=document.createElement("div");grid.className="gallery-grid";root.append(grid);
    const redrawGrid=()=>{
      summary.textContent=product.gallery.length+" 张新增商品图，已选 "+product.gallery.filter(x=>x.use).length+" 张进入生成包。节点正、侧、背和细节图也可作为参考。";
      grid.replaceChildren();
      for(const entry of product.gallery){
        const card=document.createElement("article");attachPreview(card,entry.asset,"image");
        const select=document.createElement("select");select.setAttribute("aria-label","商品视角 "+entry.asset.name);
        for(const a of ["待标注","正面","侧面","背面","细节","包装","使用场景","尺寸","其他"]){const option=document.createElement("option");option.value=option.textContent=a;select.append(option);}
        select.value=entry.angle;select.onchange=()=>{entry.angle=select.value;persist();};
        const label=document.createElement("label"),check=document.createElement("input");check.type="checkbox";check.checked=entry.use;check.onchange=()=>{entry.use=check.checked;persist();redrawGrid();};label.append(check,"用于 Muse");
        const row=document.createElement("div");row.className="row";row.append(button(entry.main?"主图":"设为主图",()=>{product.gallery.forEach(x=>x.main=x===entry);redraw();redrawGrid();}),button("移出",()=>{product.gallery=product.gallery.filter(x=>x!==entry);redraw();redrawGrid();}));
        const name=document.createElement("small");name.textContent=entry.asset.name;name.title=entry.asset.name;card.append(name,select,label,row);grid.append(card);
      }
    };redrawGrid();
  });
}
function snapshot(){
  return {product:structuredClone(project.product),clothes:structuredClone(nodeBy("change")),script:flow(),clip:project.currentClip||null};
}
function changeVersion(kind,apply){
  const before=snapshot();apply();loadDefaults();
  project.versions[kind]={before,after:snapshot(),offsetBefore:0,offsetAfter:0,audio:"mute"};
  project.versions[kind].after.clip=null;project.currentClip=null;markShots();redraw();
}
const oldSwap=$("swap").onclick;
$("swap").onclick=()=>openStudio("一键换商品",root=>{
  const intro=document.createElement("p");intro.textContent="换品后更新已连接镜头的动作、台词和特写，并保留换品前的版本。";root.append(intro);
  const draft={name:"",purpose:"",handling:"",closeup:"",claim:"",source:"",images:{},gallery:[]};
  for(const [k,l] of Object.entries({name:"新商品名",purpose:"用途",handling:"演示动作或挂点",closeup:"特写内容",claim:"已核实卖点",source:"规格、证据或链接"}))field(root,l,draft[k],v=>draft[k]=v);
  root.append(button("应用换品并打开对照",()=>{if(!draft.name.trim()){tell("先填写新商品名。");return;}changeVersion("product",()=>{project.previous={product:structuredClone(project.product),preset:project.preset,statuses:project.nodes.filter(n=>n.type==="shot").map(n=>[n.id,n.status])};project.product=draft;project.preset="custom";});compareDialog("product");}),button("试用示例保温杯",()=>{changeVersion("product",oldSwap);compareDialog("product");}));
});
$("wardrobe").onclick=()=>openStudio("一键换装",root=>{
  const n=nodeBy("change");if(!n){root.append("请先添加或恢复变装节点。");return;}
  const draft={before:n.before,after:n.after,cut:n.cut,text:n.text};
  for(const [k,l] of Object.entries({before:"变装前",after:"变装后",cut:"切换帧或动作",text:"机位、光向与接触阴影约束"}))field(root,l,draft[k],v=>draft[k]=v,k==="text"?"textarea":"text");
  root.append(button("应用换装并打开对照",()=>{changeVersion("wardrobe",()=>Object.assign(n,draft));compareDialog("wardrobe");}));
});
$("compare").onclick=()=>compareDialog(project.versions.wardrobe?"wardrobe":"product");
function compareDialog(kind){
  const version=project.versions[kind]??={before:snapshot(),after:snapshot(),offsetBefore:0,offsetAfter:0,audio:"mute"};
  openStudio("改版前后视频对照",root=>{
    const tabs=document.createElement("div");tabs.className="row";for(const [k,text] of [["product","换商品"],["wardrobe","换装"]]){const b=button(text,()=>compareDialog(k));b.classList.toggle("primary",kind===k);tabs.append(b);}root.append(tabs);
    const layout=document.createElement("div");layout.className="compare-grid";root.append(layout);
    const players={};
    for(const [key,title,offsetKey] of [["before","修改前","offsetBefore"],["after","修改后","offsetAfter"]]){
      const side=document.createElement("article"),head=document.createElement("h3");head.textContent=title;side.append(head);
      const model=version[key];const caption=document.createElement("p");caption.textContent=model.product.name+" · "+(model.clothes?.after||"服装待填写");side.append(caption);
      if(model.clip)players[key]=attachPreview(side,model.clip,"video");
      dropzone(side,model.clip?"替换这条视频":"拖入或选择试片","video/*",false,async([file])=>{model.clip=await keepFile(file);if(key==="after")project.currentClip=model.clip;persist();drawNodes();compareDialog(kind);});
      const offset=field(side,"对齐起点（秒）",version[offsetKey],v=>version[offsetKey]=Math.max(0,Number(v)||0),"number");offset.step=".01";offset.min="0";
      layout.append(side);
    }
    const info=document.createElement("details");const sum=document.createElement("summary");sum.textContent="查看脚本变化";info.append(sum);
    const script=document.createElement("pre");script.textContent=version.before.script.map((s,i)=>"镜头 "+(i+1)+" 原版 "+s.action+" "+s.line+"\n       新版 "+(version.after.script[i]?.action||"")+" "+(version.after.script[i]?.line||"")).join("\n\n");info.append(script);root.append(info);
    const controls=document.createElement("div");controls.className="row";root.append(controls);
    const ready=()=>players.before&&players.after;
    const slider=document.createElement("input");slider.type="range";slider.min=0;slider.step=.01;slider.disabled=true;slider.setAttribute("aria-label","同步对照进度");
    const sync=time=>{for(const [key,offset] of [["before","offsetBefore"],["after","offsetAfter"]])if(players[key])players[key].currentTime=Number(time)+version[offset];};
    if(ready()){
      const duration=()=>Math.min(players.before.duration-version.offsetBefore,players.after.duration-version.offsetAfter);
      const update=()=>{const d=duration();if(Number.isFinite(d)&&d>0){slider.disabled=false;slider.max=d;slider.value=0;}};
      for(const m of Object.values(players)){m.addEventListener("loadedmetadata",update);if(m.readyState>=1)update();}
      players.before.ontimeupdate=()=>{if(players.before.paused)return;const time=players.before.currentTime-version.offsetBefore;slider.value=time;if(time>=duration()){players.before.pause();players.after.pause();}else if(Math.abs(players.after.currentTime-version.offsetAfter-time)>.18)players.after.currentTime=time+version.offsetAfter;};
    }
    slider.oninput=()=>sync(slider.value);root.append(slider);
    controls.append(button("同步播放",async()=>{if(!ready()){tell("请先导入前后两条视频。");return;}sync(slider.value);try{await Promise.all(Object.values(players).map(m=>m.play()));}catch{tell("等待视频加载后再播放。");}}),
      button("暂停",()=>Object.values(players).forEach(m=>m.pause())),
      button("导出并排对比 MP4",async()=>{
        if(!version.before.clip||!version.after.clip){tell("请先导入前后两条视频。");return;}
        await runJob("compare",async()=>({before:await sendAsset(version.before.clip),after:await sendAsset(version.after.clip),offsetBefore:version.offsetBefore,offsetAfter:version.offsetAfter,name:kind==="wardrobe"?"换装":"换商品",audio:version.audio}));
      }));
    const sound=document.createElement("select");sound.setAttribute("aria-label","对比视频音轨");
    for(const [k,name] of [["mute","静音"],["before","使用修改前音轨"],["after","使用修改后音轨"]])sound.add(new Option(name,k));
    sound.value=version.audio;sound.onchange=()=>{version.audio=sound.value;persist();};controls.append(sound);
  });
}
function panelTools(n,panel){
  const group=document.createElement("div");group.className="row node-tools";
  const custom=button("自定义字段",()=>openStudio(n.title+" · 自定义字段",root=>{
    n.fields??=[];
    const draw=()=>{
      root.replaceChildren();
      for(const fieldInfo of n.fields){
        const row=document.createElement("div");row.className="custom-row";
        field(row,"字段名",fieldInfo.label,v=>fieldInfo.label=v);
        field(row,"字段内容",fieldInfo.value,v=>fieldInfo.value=v,"textarea");
        row.append(button("移除",()=>{n.fields=n.fields.filter(x=>x!==fieldInfo);persist();draw();}));root.append(row);
      }
      root.append(button("添加字段",()=>{n.fields.push({label:"",value:""});persist();draw();}));
    };draw();
  }));
  const dup=button("复制节点",()=>{const copy=structuredClone(n);copy.id=crypto.randomUUID();copy.x+=44;copy.y+=48;copy.title+="副本";project.nodes.push(copy);selected=copy.id;redraw();});
  group.append(custom,dup);
  if(n.type==="product")group.prepend(button("商品图库 "+(project.product.gallery?.length||0),gallery));
  if(n.type==="upscale")group.prepend(button("打开 4K 超分",()=>$("upscale").click()));
  if(n.type==="change")group.prepend(button("一键换装",()=>$("wardrobe").click()));
  const w=document.createElement("select");w.setAttribute("aria-label","节点宽度");
  for(const px of [190,218,260,320,400])w.add(new Option("节点宽度 "+px,px));
  w.value=n.width||218;w.onchange=()=>{n.width=Number(w.value);redraw();};
  group.append(w,button("连接到…",()=>openStudio("从「"+n.title+"」连线",root=>{
    const list=document.createElement("div");list.className="row";root.append(list);
    for(const target of project.nodes.filter(x=>x!==n)){
      const isLinked=project.edges.some(([a,b])=>a===n.id&&b===target.id);
      list.append(button((isLinked?"断开 ":"连接 ")+target.title,()=>{if(isLinked)project.edges=project.edges.filter(([a,b])=>a!==n.id||b!==target.id);else project.edges.push([n.id,target.id]);redraw();viewEditor.close();}));
    }
  })));
  if(!["plan","reference","identity","product","change","review"].includes(n.id)){
    group.append(button("删除节点",()=>{project.nodes=project.nodes.filter(x=>x!==n);project.edges=project.edges.filter(edge=>!edge.includes(n.id));selected=null;redraw();}));
  }
  panel.insertBefore(group,panel.children[2]||null);
  const notes=document.createElement("section");notes.className="node-notes";
  field(notes,"节点备注",n.note,v=>n.note=v,"textarea");
  if(n.type!=="identity")field(notes,"画布预览说明",n.summary,v=>n.summary=v,"textarea");
  panel.append(notes);
  if(n.type==="change"&&n.showWardrobe){
    field(panel,"上衣来源链接",n.source,v=>n.source=v,"url");
    if(/^https?:\/\//i.test(n.source||"")){const link=document.createElement("a");link.href=n.source;link.textContent="查看上衣商品页";link.target="_blank";link.rel="noopener";panel.append(link);}
  }
  if(n.type==="comparison"){
    field(panel,"左侧标注",n.leftLabel,v=>n.leftLabel=v);
    field(panel,"右侧标注",n.rightLabel,v=>n.rightLabel=v);
    upload(panel,"并排视频",n.media,v=>{n.media=v;n.poster=null;},"video/*");
    panel.append(button("打开同步对照与导出",()=>compareDialog(n.id==="product-comparison"?"product":"wardrobe")));
  }
  if(n.type==="reference"&&/^https?:\/\//i.test(n.url||"")){
    const link=document.createElement("a");link.href=n.url;link.target="_blank";link.rel="noopener";link.textContent="打开原作者的抖音作品";panel.append(link);
  }
}
showPanel=function(){showBasePanel();const n=nodeBy(selected);if(n)panelTools(n,$("panel"));};
const baseText=nodeText;
nodeText=function(n){return n.summary||(["tree","hairclip"].includes(project.preset)&&n.example?n.text||n.example:baseText(n));};
drawNodes=function(){
  renderBaseNodes();
  for(const n of project.nodes){
    const e=$("nodes").querySelector('[data-id="'+CSS.escape(n.id)+'"]');
    if(n.width)e.style.width=n.width+"px";
    if(n.featured)e.classList.add("featured");
    if(n.type==="change"&&n.showWardrobe)paintWardrobe(e,n);
    if(n.type==="comparison")paintComparison(e,n);
    if(n.type==="reference"&&n.media?.kind==="video")enableNodeVideo(e.querySelector("video"));
    if(n.type==="product"&&n.showPrevious&&project.versions.product?.before.product){
      const before=project.versions.product.before.product;
      const pair=document.createElement("div");pair.className="product-pair";
      const old=document.createElement("article"),next=document.createElement("article");
      if(before.images?.front)attachPreview(old,before.images.front,"image");
      const preview=e.querySelector(".preview");
      if(preview){preview.classList.remove("preview");next.append(preview);}
      for(const [card,label,material] of [[old,"换品前 · "+before.name,before],[next,"换品后 · "+project.product.name,project.product]]){
        const caption=document.createElement("h3");caption.textContent=label;card.prepend(caption);
        const details=document.createElement("div");details.className="product-detail-photos";
        for(const shot of material.detailPhotos||[]){
          const thumb=button("",event=>{event.stopPropagation();openStudio(material.name+" · "+shot.label,root=>attachPreview(root,shot.image,"image").className="product-detail-full");});
          attachPreview(thumb,shot.image,"image");
          const text=document.createElement("span");text.textContent=shot.label;thumb.append(text);details.append(thumb);
        }
        card.append(details);pair.append(card);
      }
      e.querySelector("header").after(pair);
    }
    e.oncontextmenu=event=>{event.preventDefault();selected=n.id;drawNodes();showPanel();};
    e.ondragover=event=>{event.preventDefault();e.classList.add("drop-target");};
    e.ondragleave=()=>e.classList.remove("drop-target");
    e.ondrop=async event=>{
      event.preventDefault();event.stopPropagation();e.classList.remove("drop-target");
      const list=[...event.dataTransfer.files];
      try{
        if(n.type==="product"){
          const images=list.filter(f=>f.type.startsWith("image/"));
          for(const file of images)project.product.gallery.push({id:crypto.randomUUID(),asset:await keepFile(file),angle:"待标注",use:true,main:false});
          if(images.length){markShots();redraw();gallery();}else tell("请拖入商品图片。");
        }else if(n.type==="identity"){
          if(project.locked){tell("人物已锁定，先在节点内解锁。");return;}
          const file=list.find(f=>f.type.startsWith("image/"));if(!file)return;
          (n.assets??={}).face=await keepFile(file);redraw();
        }else if(n.type==="comparison"){
          const file=list.find(f=>f.type.startsWith("video/"));if(!file)return;
          n.media=await keepFile(file);n.poster=null;redraw();
        }else{
          const file=list.find(f=>/^(image|video)\//.test(f.type));if(!file)return;
          n.media=await keepFile(file);redraw();
        }
      }catch(error){tell(error.message);}
    };
  }
  sizeBoard();
  drawWires();
};
function sizeBoard(){
  const bounds={left:-22,top:70,right:320,bottom:250};
  for(const [i,card] of [...$("nodes").children].entries()){
    const n=project.nodes[i];
    bounds.left=Math.min(bounds.left,n.x-22);bounds.top=Math.min(bounds.top,n.y-20);
    bounds.right=Math.max(bounds.right,n.x+card.offsetWidth+22);
    bounds.bottom=Math.max(bounds.bottom,n.y+card.offsetHeight+20);
  }
  const group=$("world").querySelector(".group");
  Object.assign(group.style,{left:bounds.left+"px",top:bounds.top+"px",width:(bounds.right-bounds.left)+"px",height:(bounds.bottom-bounds.top)+"px"});
  const title=$("world").querySelector(".boardlabel");
  title.style.left=bounds.left+22+"px";title.style.top=bounds.top-33+"px";
  return bounds;
}
fit=function(){
  const v=$("viewport"),{left,top,right,bottom}=sizeBoard();
  const width=right-left,height=bottom-top+33;
  const z=Math.max(.1,Math.min(1.25,(v.clientWidth-116)/width,(v.clientHeight-94)/height));
  view={x:(v.clientWidth-width*z)/2-left*z+13,y:24-(top-33)*z,z};applyView();
};
$('fit').onclick=fit;
$("fullscreen").onclick=async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  }catch{
    tell("无法使用页面全屏，请按 F11 切换浏览器全屏。");
  }
};
document.addEventListener("fullscreenchange",()=>{
  $("fullscreen").textContent=document.fullscreenElement?"退出全屏":"全屏";
  requestAnimationFrame(fit);
});
drawWires=function(){
  const svg=$("wires");svg.replaceChildren();
  for(const [a,b] of project.edges){
    const from=nodeBy(a),to=nodeBy(b);if(!from||!to)continue;
    const start=$("nodes").querySelector('[data-id="'+CSS.escape(a)+'"]'),end=$("nodes").querySelector('[data-id="'+CSS.escape(b)+'"]');if(!start||!end)continue;
    const ix=from.x+start.offsetWidth,ox=to.x,iy=from.y+start.offsetHeight*.5,oy=to.y+end.offsetHeight*.5,curve=Math.max(60,Math.abs(ox-ix)*.5);
    const path=document.createElementNS("http://www.w3.org/2000/svg","path");
    const changeToProduct=project.productBranch&&a==="change"&&b==="product"&&from.y+start.offsetHeight<to.y;
    const startX=from.x+start.offsetWidth/2,endX=to.x+end.offsetWidth/2;
    const startY=from.y+start.offsetHeight,endY=to.y,middleY=(startY+endY)/2;
    path.setAttribute("d",changeToProduct
      ?`M${startX} ${startY} C${startX} ${middleY} ${endX} ${middleY} ${endX} ${endY}`
      :`M${ix} ${iy} C${ix+curve} ${iy} ${ox-curve} ${oy} ${ox} ${oy}`);
    path.setAttribute("stroke","#159fe8");path.setAttribute("stroke-width","1.65");path.setAttribute("fill","none");svg.append(path);
  }
};
function collectAssets(value,keys=new Set()){
  if(value&&typeof value==="object"){
    if(value.key&&value.kind)keys.add(value.key);
    for(const item of Object.values(value))collectAssets(item,keys);
  }return keys;
}
function fileData(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
$("save").onclick=async()=>{
  try{
    const stored=structuredClone(project),files={};
    for(const key of collectAssets(stored)){const blob=await dbRequest("readonly",s=>s.get(key));if(blob)files[key]={data:await fileData(blob),name:blob.name||key};}
    download("短视频项目与素材.json",JSON.stringify({project:stored,files}),"application/json");tell("已导出项目与已上传的素材。");
  }catch(e){tell(e.message);}
};
$("import").onchange=async()=>{
  const f=$("import").files[0];if(!f)return;
  try{
    const backup=JSON.parse(await f.text()),data=backup.project||backup;if(!valid(data))throw new Error("文件不是画布项目。");
    for(const [key,file] of Object.entries(backup.files||{})){
      if(!/^data:(image|video)\//.test(file.data))continue;
      const blob=await (await fetch(file.data)).blob();
      await dbRequest("readwrite",s=>s.put(new File([blob],file.name,{type:blob.type}),key));
      assetUrls.delete(key);
    }
    project=data;loadDefaults();selected=null;linkFrom=null;redraw();fit();tell("已打开项目。");
  }catch(e){tell(e.message);}finally{$("import").value="";}
};
async function api(path,body){
  const response=await fetch(path,body===undefined?{}:{method:"POST",headers:{"X-Canvas-Request":"1",...(body instanceof Blob?{}:{"Content-Type":"application/json"})},body:body instanceof Blob?body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"本地处理请求失败。");
  return data;
}
async function sendAsset(asset){
  const blob=await blobFor(asset);if(!blob)throw new Error("请先添加素材。");
  return (await api("/api/assets",blob)).id;
}
function addResult(result){
  const tray=$("job-result");
  tray.replaceChildren();
  const title=document.createElement("strong");title.textContent=result.name;
  const detail=document.createElement("p");detail.textContent=result.detail||result.path;
  tray.append(title,detail);
  if(result.path){const output=document.createElement("code");output.textContent=result.path;tray.append(output);}
  if(result.url){const a=document.createElement("a");a.href=result.url;a.download=result.name;a.textContent="下载结果";tray.append(a);}
  tray.hidden=false;
}
async function runJob(kind,make){
  if(!isLocal){tell("请运行「启动本地画布.cmd」，从启动器打开本地页面后使用处理功能。");return;}
  const tray=$("job-result");tray.hidden=false;tray.textContent="正在准备素材…";
  try{
    const {job}=await api("/api/"+kind,await make());
    for(;;){
      const result=await api("/api/jobs/"+job);
      if(result.state==="failed")throw new Error(result.detail);
      if(result.state==="done"){addResult(result);tell("本地处理已完成。");return;}
      tray.textContent=result.state==="queued"?"已排队，等待本地处理。":(result.detail||"本地处理中…");
      await new Promise(resolve=>setTimeout(resolve,1200));
    }
  }catch(error){tray.textContent=error.message;tell(error.message);}
}
function projectScript(){
  return project.nodes.filter(n=>n.type==="shot").map(n=>n.title+"\n"+nodeText(n)+(n.note?"\n备注："+n.note:"")+(n.fields?.length?"\n"+n.fields.map(f=>f.label+"："+f.value).join("\n"):"")).join("\n\n");
}
$("muse").onclick=()=>openStudio("Muse Swap · 交接",root=>{
  const ref=nodeBy("reference"),identity=nodeBy("identity"),plan=nodeBy("plan"),change=nodeBy("change");
  const caption=document.createElement("p");caption.textContent=isLocal?(capabilities.muse?"可在本机打包参考素材与分镜，之后手动导入 Muse。":"正在检查本机 Muse Swap…"):"本地运行版才能调用 Muse Swap。请双击「启动本地画布.cmd」，从本地地址进入。";root.append(caption);
  const detail=document.createElement("p");detail.textContent=(ref?.media?"参考视频已绑定":"参考视频未上传")+" · "+(identity?.assets?.face?"定稿脸已绑定":"定稿脸未上传");
  root.append(detail);
  const notes=document.createElement("pre");notes.textContent=projectScript();root.append(notes);
  root.append(button("生成 Muse Swap ZIP",async()=>{
    if(!ref?.media||!identity?.assets?.face){tell("打包前请绑定本地参考视频和定稿脸。");return;}
    viewEditor.close();
    await runJob("muse",async()=>{
      const assets=[];
      const enqueue=(asset,label)=>{if(asset)assets.push({asset,label});};
      for(const [k,a] of Object.entries(identity.assets))if(k!=="face")enqueue(a,"人物参考 "+k);
      for(const [k,a] of Object.entries(project.product.images))enqueue(a,"商品 "+k);
      for(const g of project.product.gallery||[])if(g.use)enqueue(g.asset,"商品 "+g.angle+" "+g.asset.name);
      for(const [k,a] of Object.entries(change?.assets||{}))enqueue(a,"变装 "+k);
      for(const n of project.nodes)if(n!==ref&&n.type!=="comparison"&&n.media)enqueue(n.media,n.title);
      if(assets.length>200)throw new Error("单次生成包请勾选 200 个以内的素材，可在图库调整选中项。");
      const bound=[];
      for(const entry of assets)bound.push({id:await sendAsset(entry.asset),label:entry.label,kind:entry.asset.kind||"image"});
      return {reference:await sendAsset(ref.media),face:await sendAsset(identity.assets.face),assets:bound,
        task:[plan?.text,plan?.scene,change?.before,change?.after,change?.cut].filter(Boolean).join("。"),identity:identity.text,
        product:[project.product.name,project.product.handling,project.product.closeup,project.product.source].filter(Boolean).join("。"),script:projectScript(),
        shots:project.nodes.filter(n=>n.type==="shot").map(n=>({start:n.stage===undefined?undefined:flow()[n.stage].time[0],action:nodeText(n)}))};
    });
  }),button("下载文字版分镜",()=>$("export").click()));
});
$("upscale").onclick=()=>openStudio("本地 4K 超分",root=>{
  const p=document.createElement("p");
  p.textContent="保持原画幅，长边输出 3840，保留音轨。AI 增强使用 Real-ESRGAN，需要支持 Vulkan 的显卡。普通放大可使用 CPU。";
  root.append(p);
  let clip=project.currentClip;
  const fileInfo=document.createElement("p");
  fileInfo.textContent=clip?.name||"尚未导入视频";
  root.append(fileInfo);
  const name=field(root,"输出文件名",clip?.name?.replace(/\.[^.]+$/,"")||"短视频",()=>{});
  dropzone(root,"导入视频","video/*",false,async([file])=>{
    clip=await keepFile(file);project.currentClip=clip;persist();
    name.value=file.name.replace(/\.[^.]+$/,"");fileInfo.textContent=file.name+" · "+humanSize(file.size);
  });
  const label=document.createElement("label");
  label.textContent="处理方式";
  const mode=document.createElement("select");
  mode.add(new Option("AI 增强 · Real-ESRGAN","ai"));
  mode.add(new Option("普通放大 · Lanczos","lanczos"));
  label.append(mode);root.append(label);
  root.append(button("开始超分",async()=>{
    if(!clip){tell("请先导入视频。");return;}
    viewEditor.close();
    await runJob("upscale",async()=>({video:await sendAsset(clip),name:name.value,mode:mode.value}));
  }));
});
$("gallery").onclick=gallery;

drawNodes();
showPanel();
fit();
if(isLocal)api("/api/status").then(result=>{capabilities=result;}).catch(()=>tell("本地处理服务未连接。"));
