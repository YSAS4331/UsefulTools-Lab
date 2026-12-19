const $ = (selector, root = document) => root.querySelector(selector);

const mount = async (context) => {
  const pageRoot = context?.root || document;
  const doc = pageRoot.nodeType === 9 ? pageRoot : pageRoot.ownerDocument;
  const mode = context?.mode || "normal";
  const root = pageRoot.matches?.("#tool.image-editor")
    ? pageRoot
    : $("#tool.image-editor", pageRoot);
  if (!root) return;

  const storage = window.spaRouter?.commonStorage;
  const createIcons = storage?.get("createIcons");
  const lucideIcons = storage?.get("lucideIcons");
  createIcons?.({ icons: lucideIcons, root });

  const canvas = $("#editor-canvas", root);
  const ctx = canvas.getContext("2d");
  const $id = id => $("#" + id, root);
  const status = $id("editor-status");
  const signal = context.signal || new AbortController().signal;
  let W = canvas.width, H = canvas.height;
  const canvasStage = $id("editor-body").querySelector(".canvas-stage");
  const canvasBoard = $id("editor-body").querySelector(".canvas-board");
  const zoomValue = $id("zoom-reset");
  let zoom = 1;
  const updateZoomLayout = () => {
    const styles = getComputedStyle(canvasStage);
    const availableWidth = Math.max(120, canvasStage.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight));
    const baseWidth = Math.min(1000, availableWidth);
    canvasBoard.style.width = `${baseWidth * zoom}px`;
    canvasBoard.style.justifySelf = zoom > 1 ? "start" : "center";
    canvasBoard.style.alignSelf = zoom > 1 ? "start" : "center";
    zoomValue.textContent = `${Math.round(zoom * 100)}%`;
    $id("zoom-out").disabled = zoom <= .25;
    $id("zoom-in").disabled = zoom >= 3;
  };
  const setZoom = value => {
    zoom = Math.max(.25, Math.min(3, Math.round(value * 20) / 20));
    updateZoomLayout();
  };
  $id("zoom-out").addEventListener("click", () => setZoom(zoom - .1), {signal});
  $id("zoom-in").addEventListener("click", () => setZoom(zoom + .1), {signal});
  zoomValue.addEventListener("click", () => setZoom(1), {signal});
  canvasStage.addEventListener("wheel", event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setZoom(zoom + (event.deltaY < 0 ? .1 : -.1));
  }, {passive:false,signal});
  const zoomObserver = new ResizeObserver(updateZoomLayout);
  zoomObserver.observe(canvasStage);
  updateZoomLayout();
  const savedSettings = storage?.get("imageEditor:settings") || {};
  let preserveAspectRatioByDefault = savedSettings.preserveAspectRatio !== false;
  const aspectRatioSetting = $id("setting-preserve-aspect-ratio");
  aspectRatioSetting.checked = preserveAspectRatioByDefault;
  aspectRatioSetting.addEventListener("change", () => {
    preserveAspectRatioByDefault = aspectRatioSetting.checked;
    storage?.set("imageEditor:settings", {preserveAspectRatio: preserveAspectRatioByDefault});
  }, {signal});
  const items = [];
  const imageCache = new Map();
  let backgroundColor = "#ffffff";
  let selectedId = null;
  let selectedIds = new Set();
  let nextId = 1;
  let gesture = null;
  let activeTool = "select";
  let alignmentGuides = null;
  let handoff = context?.data?.handoff ?? storage?.get("imageEditor:handoff") ?? null;
  let history = [];
  let historyIndex = -1;
  let applyingHistory = false;
  let cleanSnapshot = null;
  let unregisterBeforeLeave = null;

  const selected = () => items.find(item => item.id === selectedId) || null;
  const membersOf = item => item?.groupId ? items.filter(layer => layer.groupId === item.groupId) : item ? [item] : [];
  const selectItem = (item, additive = false) => {
    const ids = membersOf(item).map(layer => layer.id);
    if (additive) {
      const allSelected = ids.every(id => selectedIds.has(id));
      for (const id of ids) allSelected ? selectedIds.delete(id) : selectedIds.add(id);
    } else selectedIds = new Set(ids);
    selectedId = selectedIds.has(item?.id) ? item.id : ([...selectedIds].at(-1) ?? null);
  };
  const inspector = $id("editor-inspector");
  const panelButtons = {
    layers: $id("toggle-layers"),
    properties: $id("toggle-properties")
  };
  const panelElements = {
    layers: $id("layers-panel"),
    properties: $id("properties-panel")
  };
  const setPanelVisible = (name, visible) => {
    panelElements[name].hidden = !visible;
    panelButtons[name].setAttribute("aria-pressed", String(visible));
    panelButtons[name].title = name === "layers"
      ? (visible ? "レイヤーパネルを非表示" : "レイヤーパネルを表示")
      : (visible ? "プロパティパネルを非表示" : "プロパティパネルを表示");
    const anyVisible = Object.values(panelElements).some(panel => !panel.hidden);
    inspector.hidden = !anyVisible;
    $id("editor-body").classList.toggle("has-inspector", anyVisible);
  };
  panelButtons.layers.addEventListener("click", () => {
    setPanelVisible("layers", panelElements.layers.hidden);
  }, {signal});
  panelButtons.properties.addEventListener("click", () => {
    setPanelVisible("properties", panelElements.properties.hidden);
  }, {signal});
  const setStatus = message => { status.textContent = message; };
  const makeId = () => "layer-" + nextId++;
  const labelFor = item => item.name || ({image:"画像",text:"テキスト",rect:"長方形",ellipse:"楕円",path:"フリーハンド"}[item.type] || "レイヤー");
  const snapshot = () => ({
    version:1, width:W, height:H, background:backgroundColor,
    layers:items.map(({image,...item}) => ({...item}))
  });

  const saveHistory = () => {
    if (applyingHistory) return;
    history = history.slice(0,historyIndex + 1);
    history.push(JSON.stringify(snapshot()));
    if (history.length > 80) history.shift();
    historyIndex = history.length - 1;
    updateHistoryButtons();
  };

  const updateHistoryButtons = () => {
    $id("editor-undo").disabled = historyIndex <= 0;
    $id("editor-redo").disabled = historyIndex >= history.length - 1;
  };

  const updateCanvasSizeUI = () => {
    $id("canvas-width").value = W;
    $id("canvas-height").value = H;
    $id("canvas-dimensions").textContent = `${W} × ${H} px`;
    $id("canvas-export-dimensions").textContent = `PNG · ${W} × ${H}`;
    canvasBoard.style.aspectRatio = `${W} / ${H}`;
    updateZoomLayout();
  };
  const applyCanvasSize = () => {
    const width = Number($id("canvas-width").value);
    const height = Number($id("canvas-height").value);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 10000 || height > 10000) {
      setStatus("幅と高さは1〜10000の整数で指定してください");
      updateCanvasSizeUI();
      return;
    }
    if (width === W && height === H) return;
    W = width;
    H = height;
    canvas.width = W;
    canvas.height = H;
    updateCanvasSizeUI();
    saveHistory();
    renderAll();
    setStatus(`キャンバスサイズを ${W} × ${H} px に変更しました`);
  };
  $id("apply-canvas-size").addEventListener("click", applyCanvasSize, {signal});
  for (const id of ["canvas-width","canvas-height"]) {
    $id(id).addEventListener("keydown", event => {
      if (event.key === "Enter") applyCanvasSize();
    }, {signal});
  }

  const restore = async index => {
    if (index < 0 || index >= history.length) return;
    applyingHistory = true;
    const data = JSON.parse(history[index]);
    W = Math.max(1, Math.min(10000, Number(data.width) || 1200));
    H = Math.max(1, Math.min(10000, Number(data.height) || 750));
    canvas.width = W;
    canvas.height = H;
    updateCanvasSizeUI();
    backgroundColor = data.background || "#ffffff";
    $id("background-color").value = backgroundColor;
    items.length = 0;
    for (const layer of data.layers || []) {
      const item = {...layer};
      if (item.src) item.image = await getImage(item.src);
      items.push(item);
    }
    selectedId = items.some(item => item.id === selectedId) ? selectedId : null;
    selectedIds = new Set([...selectedIds].filter(id => items.some(item => item.id === id)));
    if (selectedId) selectedIds.add(selectedId);
    nextId = Math.max(0,...items.flatMap(item => [Number(String(item.id).split("-").pop()) || 0, Number(String(item.groupId || "").split("-").pop()) || 0])) + 1;
    historyIndex = index;
    applyingHistory = false;
    renderAll();
    updateHistoryButtons();
  };

  const getImage = src => {
    if (imageCache.has(src)) return imageCache.get(src);
    const promise = new Promise((resolve,reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
    imageCache.set(src,promise);
    return promise;
  };

  const parseSvgColor = value => value && value !== "none" ? value : null;
  const svgStyle = (element, inherited = {}) => {
    const style = {...inherited};
    const declarations = Object.fromEntries((element.getAttribute("style") || "").split(";").map(part => {
      const index = part.indexOf(":");
      return index < 0 ? ["",""] : [part.slice(0,index).trim(),part.slice(index+1).trim()];
    }).filter(([key]) => key));
    for (const key of ["fill","stroke","stroke-width","opacity","font-size","font-family","font-weight","text-anchor"]) {
      const value = element.getAttribute(key) || declarations[key];
      if (value) style[key] = value;
    }
    return style;
  };
  const importSvgFile = async file => {
    const source = await file.text();
    const documentSvg = new DOMParser().parseFromString(source,"image/svg+xml");
    const svg = documentSvg.documentElement;
    if (svg.localName !== "svg" || documentSvg.querySelector("parsererror")) throw new Error("Invalid SVG");
    const viewBox = (svg.getAttribute("viewBox") || "").trim().split(/[ ,]+/).map(Number);
    const hasViewBox = viewBox.length === 4 && viewBox.every(Number.isFinite);
    const width = hasViewBox ? viewBox[2] : parseFloat(svg.getAttribute("width")) || W;
    const height = hasViewBox ? viewBox[3] : parseFloat(svg.getAttribute("height")) || H;
    const originX = hasViewBox ? viewBox[0] : 0;
    const originY = hasViewBox ? viewBox[1] : 0;
    const scale = Math.min(W / Math.max(1,width), H / Math.max(1,height));
    const scaleX = scale, scaleY = scale;
    const offsetX = (W - width * scale) / 2;
    const offsetY = (H - height * scale) / 2;
    const imported = [];
    let groupCounter = 0;
    const getPathBounds = element => {
      const probe = doc.createElementNS("http://www.w3.org/2000/svg","svg");
      probe.setAttribute("width","1"); probe.setAttribute("height","1");
      probe.style.cssText = "position:fixed;left:-10000px;top:-10000px;visibility:hidden;overflow:visible";
      const clone = element.cloneNode(true);
      clone.removeAttribute("transform");
      probe.append(clone); doc.body.append(probe);
      let box;
      try { box = clone.getBBox(); } finally { probe.remove(); }
      return {x:box.x,y:box.y,width:box.width,height:box.height};
    };
    const walk = async (element, inherited = {}, groupId = null, transform = {x:0,y:0}) => {
      const tag = element.localName;
      if (["script","foreignObject","style","defs","title","desc","metadata","clipPath","mask","filter"].includes(tag)) return;
      const style = svgStyle(element,inherited);
      if (tag === "g") {
        const children = [...element.children].filter(child => !["title","desc"].includes(child.localName));
        const nestedGroup = children.length > 1 ? "svg-group-" + (++groupCounter) : groupId;
        const translate = /translate\(\s*([-+\d.eE]+)(?:[ ,]+([-+\d.eE]+))?\s*\)/.exec(element.getAttribute("transform") || "");
        const nextTransform = {
          x: transform.x + (translate ? Number(translate[1]) || 0 : 0),
          y: transform.y + (translate ? Number(translate[2]) || 0 : 0)
        };
        for (const child of children) await walk(child,style,nestedGroup,nextTransform);
        return;
      }
      const fillValue=style.fill || "#000000";
      const gradientMatch=/^url\(#([^)]*)\)$/.exec(fillValue);
      const gradientNode=gradientMatch ? svg.querySelector(`linearGradient[id="${CSS.escape(gradientMatch[1])}"]`) : null;
      const gradientStops=gradientNode ? [...gradientNode.querySelectorAll("stop")].slice(0,2) : [];
      const gradient=gradientStops.length===2 ? {
        enabled:true,
        color:gradientStops[1].getAttribute("stop-color") || "#ffffff",
        angle:(()=>{const x1=parseFloat(gradientNode.getAttribute("x1"))||0,y1=parseFloat(gradientNode.getAttribute("y1"))||0,x2=parseFloat(gradientNode.getAttribute("x2"))||1,y2=parseFloat(gradientNode.getAttribute("y2"))||0;return Math.round(Math.atan2(y2-y1,x2-x1)*180/Math.PI);})()
      } : null;
      const fill=parseSvgColor(gradientMatch ? (gradientStops[0]?.getAttribute("stop-color") || "#000000") : fillValue);
      const stroke = parseSvgColor(style.stroke);
      const opacity = Math.max(0,Math.min(1,Number(style.opacity ?? 1) || 0));
      if (tag === "image") {
        const href=element.getAttribute("href") || element.getAttribute("xlink:href") || element.getAttributeNS("http://www.w3.org/1999/xlink","href");
        if(!href || !href.startsWith("data:image/")) return;
        const image=await getImage(href);
        const x=parseFloat(element.getAttribute("x"))||0,y=parseFloat(element.getAttribute("y"))||0;
        const w=parseFloat(element.getAttribute("width"))||image.width,h=parseFloat(element.getAttribute("height"))||image.height;
        imported.push({type:"image",name:element.getAttribute("id")||"SVG画像",src:href,image,x:offsetX+(x+transform.x-originX)*scaleX,y:offsetY+(y+transform.y-originY)*scaleY,width:w*scaleX,height:h*scaleY,opacity,groupId});
        return;
      }
      if (tag === "text") {
        const fontSize = Math.max(1,parseFloat(style["font-size"]) || 16);
        const x = parseFloat(element.getAttribute("x")) || 0;
        const y = parseFloat(element.getAttribute("y")) || 0;
        const text = element.textContent || "";
        if (!text) return;
        const anchor = style["text-anchor"];
        ctx.save(); ctx.font = `${style["font-weight"] || 400} ${fontSize*scaleY}px ${style["font-family"] || "sans-serif"}`;
        const measured = ctx.measureText(text).width; ctx.restore();
        imported.push({type:"text",name:text.slice(0,32),text,x:offsetX+(x+transform.x-originX)*scaleX-(anchor==="middle"?measured/2:anchor==="end"?measured:0),y:offsetY+(y+transform.y-originY)*scaleY-fontSize*scaleY*.8,size:fontSize*scaleY,color:fill||"#17212b",weight:style["font-weight"]||400,fontFamily:style["font-family"]||"sans-serif",opacity,gradient,groupId});
        return;
      }
      const allowed = ["rect","circle","ellipse","line","polygon","polyline","path"];
      if (!allowed.includes(tag)) return;
      let d = "";
      if (tag === "rect") {
        const x=Number(element.getAttribute("x"))||0,y=Number(element.getAttribute("y"))||0,w=Number(element.getAttribute("width"))||0,h=Number(element.getAttribute("height"))||0;
        if (w<=0 || h<=0) return;
        d=`M ${x} ${y} h ${w} v ${h} h ${-w} Z`;
      } else if (tag === "circle" || tag === "ellipse") {
        const cx=Number(element.getAttribute("cx"))||0,cy=Number(element.getAttribute("cy"))||0;
        const rx=tag==="circle"?(Number(element.getAttribute("r"))||0):(Number(element.getAttribute("rx"))||0);
        const ry=tag==="circle"?rx:(Number(element.getAttribute("ry"))||0);
        if (rx<=0 || ry<=0) return;
        d=`M ${cx-rx} ${cy} a ${rx} ${ry} 0 1 0 ${rx*2} 0 a ${rx} ${ry} 0 1 0 ${-rx*2} 0 Z`;
      } else if (tag === "line") {
        const x1=Number(element.getAttribute("x1"))||0,y1=Number(element.getAttribute("y1"))||0,x2=Number(element.getAttribute("x2"))||0,y2=Number(element.getAttribute("y2"))||0;
        d=`M ${x1} ${y1} L ${x2} ${y2}`;
      } else if (tag === "polygon" || tag === "polyline") {
        const values=(element.getAttribute("points")||"").trim().split(/[ ,]+/).map(Number);
        if(values.length<4 || values.some(value=>!Number.isFinite(value))) return;
        d=values.reduce((path,value,index)=>path+(index%2===0?(index===0?"M ":" L "):" ")+value, "")+(tag==="polygon"?" Z":"");
      } else d=element.getAttribute("d") || "";
      if (!d) return;
      let box;
      try { box=getPathBounds(element); } catch {
        if(tag==="rect") box={x:Number(element.getAttribute("x"))||0,y:Number(element.getAttribute("y"))||0,width:Number(element.getAttribute("width"))||0,height:Number(element.getAttribute("height"))||0};
        else if(tag==="circle"||tag==="ellipse"){const rx=tag==="circle"?(Number(element.getAttribute("r"))||0):(Number(element.getAttribute("rx"))||0),ry=tag==="circle"?rx:(Number(element.getAttribute("ry"))||0);box={x:(Number(element.getAttribute("cx"))||0)-rx,y:(Number(element.getAttribute("cy"))||0)-ry,width:rx*2,height:ry*2};}
        else return;
      }
      if(!(box.width>=0&&box.height>=0) || (box.width===0&&box.height===0)) return;
      box.width=Math.max(1,box.width); box.height=Math.max(1,box.height);
      imported.push({type:"path",name:element.getAttribute("id")||tag,path:d,pathBounds:box,x:offsetX+(box.x+transform.x-originX)*scaleX,y:offsetY+(box.y+transform.y-originY)*scaleY,width:box.width*scaleX,height:box.height*scaleY,color:fill,gradient,stroke,strokeWidth:(parseFloat(style["stroke-width"])||1)*scaleX,fillRule:element.getAttribute("fill-rule")||"nonzero",opacity,groupId});
    };
    const rootStyle=svgStyle(svg);
    for(const child of svg.children) await walk(child,rootStyle);
    if(!imported.length) throw new Error("No supported SVG elements");
    const groups=new Map();
    for(const item of imported){
      item.id=makeId(); item.visible=true; item.locked=false;
      if(item.groupId){if(!groups.has(item.groupId))groups.set(item.groupId,"group-"+nextId++);item.groupId=groups.get(item.groupId);}
      item.name ||= item.type==="path"?"SVG図形":"SVGテキスト";
      items.push(item);
    }
    selectedIds=new Set(imported.map(item=>item.id)); selectedId=imported.at(-1)?.id||null;
    saveHistory(); renderAll(); setStatus(`SVGから${imported.length}個の要素を読み込みました`);
  };

  const textFontWeight = item => item.bold ? 700 : (item.weight || 400);
  const textFontStyle = item => item.italic ? "italic" : "normal";
  const textRuns = item => Array.isArray(item.runs) && item.runs.length
    ? item.runs
    : [{text:item.text || ""}];
  const textLines = item => {
    const lines = [[]];
    for (const run of textRuns(item)) {
      const parts = String(run.text ?? "").split("\n");
      parts.forEach((part,index) => {
        if (part) lines.at(-1).push({...run,text:part});
        if (index < parts.length - 1) lines.push([]);
      });
    }
    return lines;
  };
  const runFont = (item,run) => `${run.italic ?? item.italic ? "italic" : "normal"} ${run.bold === undefined ? textFontWeight(item) : (run.bold ? 700 : 400)} ${item.size}px ${item.fontFamily || "system-ui, sans-serif"}`;
  const textLayout = item => {
    const lines = textLines(item);
    let width = 24;
    let ascent = item.size * .8, descent = item.size * .2;
    for (const line of lines) {
      let lineWidth = 0;
      for (const run of line) {
        ctx.font = runFont(item,run);
        const metrics = ctx.measureText(run.text || " ");
        lineWidth += metrics.width;
        ascent = Math.max(ascent,metrics.fontBoundingBoxAscent || metrics.actualBoundingBoxAscent || item.size*.8);
        descent = Math.max(descent,metrics.fontBoundingBoxDescent || metrics.actualBoundingBoxDescent || item.size*.2);
      }
      width = Math.max(width,lineWidth);
    }
    const lineHeight = Math.max(item.size * 1.2,ascent + descent);
    return {width,height:Math.max(lineHeight,lines.length*lineHeight),ascent,descent,lineHeight,lines};
  };
  const splitTextRuns = (item,start,end,style) => {
    const source = textRuns(item), output = [];
    let offset = 0;
    for (const run of source) {
      const value = String(run.text ?? ""), runStart = offset, runEnd = offset + value.length;
      const cuts = [0,Math.max(0,Math.min(value.length,start-runStart)),Math.max(0,Math.min(value.length,end-runStart)),value.length]
        .sort((a,b)=>a-b).filter((value,index,array)=>index===0||value!==array[index-1]);
      for (let i=0;i<cuts.length-1;i++) {
        const from=cuts[i],to=cuts[i+1];
        if(to<=from) continue;
        const selected=runStart+from>=start && runStart+to<=end;
        const part={...run,text:value.slice(from,to)};
        delete part.text;
        const next={...part,...(selected?style:{}),text:value.slice(from,to)};
        const previous=output.at(-1);
        const previousStyle=previous && Object.fromEntries(Object.entries(previous).filter(([key])=>key!=="text"));
        const nextStyle=Object.fromEntries(Object.entries(next).filter(([key])=>key!=="text"));
        if(previous && JSON.stringify(previousStyle)===JSON.stringify(nextStyle)) previous.text+=next.text;
        else output.push(next);
      }
      offset=runEnd;
    }
    item.runs=output.length?output:[{text:item.text||""}];
  };
  const bounds = item => {
    if (item.type === "text") {
      const layout = textLayout(item);
      return {x:item.x,y:item.y,width:layout.width,height:layout.height};
    }
    return {x:item.x,y:item.y,width:item.width,height:item.height};
  };

  const itemFill = (item,b) => {
    if (!item.gradient?.enabled) return item.color || "#16845b";
    const angle=(Number(item.gradient.angle)||0)*Math.PI/180;
    const cx=b.width/2,cy=b.height/2;
    const dx=Math.cos(angle)*b.width/2,dy=Math.sin(angle)*b.height/2;
    const gradient=ctx.createLinearGradient(cx-dx,cy-dy,cx+dx,cy+dy);
    gradient.addColorStop(0,item.color || "#16845b");
    gradient.addColorStop(1,item.gradient.color || "#ffffff");
    return gradient;
  };

  const drawItem = item => {
    if (!item.visible) return;
    const b = bounds(item);
    ctx.save();
    ctx.globalAlpha = item.opacity ?? 1;
    ctx.translate(item.x + (item.flipX ? b.width : 0), item.y + (item.flipY ? b.height : 0));
    ctx.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1);
    if (item.type === "text") {
      const layout = textLayout(item);
      ctx.textBaseline = "alphabetic";
      if(item.backgroundEnabled && item.backgroundColor){ctx.fillStyle=item.backgroundColor;ctx.fillRect(0,0,b.width,b.height);}
      if (inlineTextEditor?.item !== item) {
        layout.lines.forEach((line,lineIndex)=>{
          let x=0;
          const baseline=layout.ascent+lineIndex*layout.lineHeight;
          for(const run of line){
            ctx.font=runFont(item,run);
            const metrics=ctx.measureText(run.text);
            const runWidth=metrics.width;
            const runStyle={...item,...run};
            ctx.fillStyle=itemFill(runStyle,{width:runWidth,height:layout.lineHeight});
            if(item.stroke && item.strokeWidth>0){ctx.strokeStyle=item.stroke;ctx.lineWidth=item.strokeWidth;ctx.strokeText(run.text,x,baseline);}
            ctx.fillText(run.text,x,baseline);
            x+=runWidth;
          }
        });
      }
    } else if (item.type === "rect") {
      ctx.fillStyle = itemFill(item,b);ctx.fillRect(0,0,b.width,b.height);
      if(item.stroke && item.strokeWidth>0){ctx.strokeStyle=item.stroke;ctx.lineWidth=item.strokeWidth;ctx.strokeRect(0,0,b.width,b.height);}
    } else if (item.type === "ellipse") {
      ctx.beginPath();ctx.ellipse(b.width/2,b.height/2,b.width/2,b.height/2,0,0,Math.PI*2);
      ctx.fillStyle = itemFill(item,b);ctx.fill();
      if(item.stroke && item.strokeWidth>0){ctx.strokeStyle=item.stroke;ctx.lineWidth=item.strokeWidth;ctx.stroke();}
    } else if (item.type === "path" && item.path) {
      const base=item.pathBounds || {x:0,y:0,width:b.width,height:b.height};
      const scaleX=b.width/Math.max(1,base.width), scaleY=b.height/Math.max(1,base.height);
      const path=new Path2D(item.path);
      if(item.color){
        ctx.save();
        ctx.scale(scaleX,scaleY);
        ctx.translate(-base.x,-base.y);
        ctx.fillStyle=itemFill(item,b);
        ctx.fill(path,item.fillRule||"nonzero");
        ctx.restore();
      }
      if(item.stroke){
        const transformedPath=new Path2D();
        transformedPath.addPath(path,new DOMMatrix([scaleX,0,0,scaleY,-base.x*scaleX,-base.y*scaleY]));
        ctx.strokeStyle=item.stroke;
        ctx.lineWidth=item.strokeWidth||1;
        ctx.stroke(transformedPath);
      }
    } else if (item.type === "image" && item.image) {
      ctx.drawImage(item.image,0,0,b.width,b.height);
    }
    ctx.restore();
    if ((selectedIds.has(item.id) || item.id === selectedId) && !item.groupId) {
      drawSelectionFrame(b);
    }
  };

  const drawSelectionFrame = b => {
    ctx.save();
    ctx.strokeStyle = "#16845b";
    ctx.lineWidth = 2;
    ctx.setLineDash([7,5]);
    ctx.strokeRect(b.x,b.y,b.width,b.height);
    ctx.setLineDash([]);
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#16845b";
    ctx.lineWidth = 2;
    ctx.fillRect(b.x+b.width-6,b.y+b.height-6,12,12);
    ctx.strokeRect(b.x+b.width-6,b.y+b.height-6,12,12);
    ctx.restore();
  };

  const draw = () => {
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0,0,W,H);
    for (const item of items) drawItem(item);

    const selectedGroups = new Set([...selectedIds].map(id => items.find(item => item.id === id)?.groupId).filter(Boolean));
    for (const groupId of selectedGroups) {
      const members = items.filter(item => item.groupId === groupId && item.visible);
      if (!members.length) continue;
      const rects = members.map(bounds);
      const left = Math.min(...rects.map(rect => rect.x));
      const top = Math.min(...rects.map(rect => rect.y));
      const right = Math.max(...rects.map(rect => rect.x + rect.width));
      const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
      drawSelectionFrame({x:left,y:top,width:right-left,height:bottom-top});
    }
    if (alignmentGuides) {
      ctx.save();
      ctx.strokeStyle = getComputedStyle(root).getPropertyValue("--accent").trim() || getComputedStyle(doc.documentElement).getPropertyValue("--accent").trim() || getComputedStyle(doc.body).getPropertyValue("--accent").trim() || "#16845b";
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      if (alignmentGuides.x !== null) {
        ctx.beginPath(); ctx.moveTo(alignmentGuides.x, 0); ctx.lineTo(alignmentGuides.x, H); ctx.stroke();
      }
      if (alignmentGuides.y !== null) {
        ctx.beginPath(); ctx.moveTo(0, alignmentGuides.y); ctx.lineTo(W, alignmentGuides.y); ctx.stroke();
      }
      ctx.restore();
    }
    if (gesture?.kind === "select") {
      const x=Math.min(gesture.startX,gesture.currentX), y=Math.min(gesture.startY,gesture.currentY);
      const width=Math.abs(gesture.currentX-gesture.startX), height=Math.abs(gesture.currentY-gesture.startY);
      ctx.save(); ctx.fillStyle="rgba(22,132,91,.10)"; ctx.strokeStyle="#16845b"; ctx.lineWidth=1.5; ctx.setLineDash([5,4]);
      ctx.fillRect(x,y,width,height); ctx.strokeRect(x,y,width,height); ctx.restore();
    }
  };

  const renderLayers = () => {
    const list = $id("layer-list");
    list.replaceChildren();
    $id("layer-count").textContent = String(items.length);
    if (!items.length) {
      const empty = doc.createElement("p");
      empty.className = "panel-empty layer-empty";
      empty.textContent = "レイヤーはありません";
      list.append(empty);
      return;
    }
    [...items].reverse().forEach(item => {
      const row = doc.createElement("div");
      row.className = "layer-row" + (selectedIds.has(item.id) || item.id === selectedId ? " is-selected" : "");

      const select = doc.createElement("button");
      select.type = "button";
      select.className = "layer-select nostyle";
      select.title = labelFor(item);
      select.setAttribute("aria-pressed", String(selectedIds.has(item.id) || item.id === selectedId));

      const typeIcon = doc.createElement("span");
      typeIcon.className = "layer-type-icon layer-type-" + item.type;
      typeIcon.setAttribute("aria-hidden", "true");
      typeIcon.textContent = ({image:"IMG",text:"T",rect:"▧"}[item.type] || "•");

      const name = doc.createElement("span");
      name.className = "layer-name";
      name.textContent = labelFor(item);

      const type = doc.createElement("span");
      type.className = "layer-type-label";
      type.textContent = item.groupId ? "グループ内 · " + ({image:"画像",text:"テキスト",rect:"図形"}[item.type] || "レイヤー") : ({image:"画像",text:"テキスト",rect:"図形"}[item.type] || "レイヤー");

      const details = doc.createElement("span");
      details.className = "layer-details";
      details.append(name,type);
      select.append(typeIcon,details);
      select.addEventListener("click",event => { selectItem(item,event.shiftKey); renderAll(); },{signal});

      const visibility = doc.createElement("button");
      visibility.type = "button";
      visibility.className = "layer-action layer-visibility nostyle";
      visibility.textContent = item.visible ? "◉" : "○";
      visibility.title = item.visible ? "非表示にする" : "表示する";
      visibility.setAttribute("aria-label", visibility.title);
      visibility.setAttribute("aria-pressed",String(!!item.visible));
      visibility.addEventListener("click",() => { item.visible=!item.visible; saveHistory(); renderAll(); },{signal});

      const lock = doc.createElement("button");
      lock.type = "button";
      lock.className = "layer-action layer-lock nostyle";
      lock.textContent = item.locked ? "▣" : "◇";
      lock.title = item.locked ? "ロック解除" : "ロック";
      lock.setAttribute("aria-label", lock.title);
      lock.setAttribute("aria-pressed",String(!!item.locked));
      lock.addEventListener("click",() => { item.locked=!item.locked; saveHistory(); renderAll(); },{signal});

      row.addEventListener("contextmenu", event => showContextMenu(event, item), {signal});
      row.append(select,visibility,lock);
      list.append(row);
    });
  };

  const updateProperties = () => {
    const item = selected();
    const selectedTextItems = [...selectedIds]
      .map(id => items.find(layer => layer.id === id))
      .filter(layer => layer?.type === "text" && !layer.locked);
    const textItem = item?.type === "text" ? item : selectedTextItems[0] || null;
    const formatField=$id("property-text");
    const nextTextValue=item?.type==="text"?item.text:"";
    if(formatField.value!==nextTextValue) formatField.value=nextTextValue;
    const formatStart=formatField.selectionStart||0,formatEnd=formatField.selectionEnd||0;
    const formatIndex=formatStart;
    const activeRun=textItem && formatStart<formatEnd?(()=>{
      let offset=0;
      for(const run of textRuns(textItem)){
        const end=offset+String(run.text??"").length;
        if(formatIndex<end)return run;
        offset=end;
      }
      return {};
    })():{};
    const activeGradient=activeRun.gradient ?? textItem?.gradient;
    const selectedRunGradient=!!activeGradient?.enabled;
    $id("delete-item").disabled = !selectedIds.size || [...selectedIds].every(id => items.find(layer => layer.id === id)?.locked);
    $id("group-items").disabled = selectedIds.size < 2 || [...selectedIds].some(id => items.find(layer => layer.id === id)?.groupId);
    $id("ungroup-items").disabled = ![...selectedIds].some(id => items.find(layer => layer.id === id)?.groupId);
    $id("background-properties").hidden = !!item;
    $id("item-properties").hidden = !item;
    $id("property-name").disabled = !item || item.locked;
    $id("property-text").disabled = !item || item.type !== "text" || item.locked;
    $id("property-bold").disabled = selectedTextItems.length === 0;
    $id("property-italic").disabled = selectedTextItems.length === 0;
    $id("property-color").disabled = !item || item.type === "image" || item.locked;
    $id("property-background-color").disabled = !item || item.type !== "text" || item.locked || !item.backgroundEnabled;
    $id("property-background-enabled").disabled = !item || item.type !== "text" || item.locked;
    $id("property-stroke-color").disabled = !item || !["text","rect","ellipse","path"].includes(item.type) || item.locked;
    $id("property-stroke-width").disabled = !item || !["text","rect","ellipse","path"].includes(item.type) || item.locked;
    $id("property-gradient").disabled = !item || item.type === "image" || item.locked;
    $id("property-gradient-color").disabled = !item || item.type === "image" || item.locked || !activeGradient?.enabled;
    $id("property-gradient-angle").disabled = !item || item.type === "image" || item.locked || !(item.gradient?.enabled || selectedRunGradient);
    $id("property-gradient-direction").disabled = !item || item.type === "image" || item.locked || !(item.gradient?.enabled || selectedRunGradient);
    $id("property-size").disabled = !item || item.type !== "text" || item.locked;
    $id("property-opacity").disabled = !item || item.locked;
    updateTextSelectionInfo();
    if (!item) return;
    $id("property-name").value = item.name || "";
    $id("property-bold").checked = activeRun.bold===undefined?!!textItem?.bold:!!activeRun.bold;
    $id("property-italic").checked = activeRun.italic===undefined?!!textItem?.italic:!!activeRun.italic;
    $id("property-color").value = activeRun.color || item.color || "#16845b";
    $id("property-background-color").value = item.backgroundColor || "#ffffff";
    $id("property-background-enabled").checked = !!item.backgroundEnabled;
    $id("property-stroke-color").value = item.stroke || "#17212b";
    $id("property-stroke-width").value = item.strokeWidth ?? 0;
    $id("property-stroke-width-value").textContent = `${item.strokeWidth ?? 0} px`;
    $id("property-gradient").checked = !!activeGradient?.enabled;
    $id("property-gradient-color").value = activeGradient?.color || "#ffffff";
    $id("property-gradient-angle").value = activeGradient?.angle ?? 0;
    $id("property-gradient-angle-value").textContent = `${activeGradient?.angle ?? 0}°`;
    const gradientAngle = Number(activeGradient?.angle ?? 0);
    $id("property-gradient-direction").value = [0,45,90,135,180,225,270,315].includes(gradientAngle) ? String(gradientAngle) : "custom";
    $id("property-size").value = item.size || 48;
    $id("property-opacity").value = Math.round((item.opacity ?? 1)*100);
  };

  const renderAll = () => { draw(); renderLayers(); updateProperties(); };
  const addItem = item => {
    item.id = makeId();
    item.name ||= labelFor(item);
    item.visible = true;
    item.locked = false;
    item.opacity = 1;
    items.push(item);
    selectedId = item.id;
    selectedIds = new Set([item.id]);
    saveHistory();
    renderAll();
  };

  const toPoint = event => {
    const rect = canvas.getBoundingClientRect();
    return {x:(event.clientX-rect.left)*W/rect.width,y:(event.clientY-rect.top)*H/rect.height};
  };
  let inlineTextEditor = null;
  const finishInlineTextEdit = (cancel = false) => {
    if (!inlineTextEditor) return;
    const {element,item,originalText,sync} = inlineTextEditor;
    if (!cancel) sync();
    inlineTextEditor = null;
    if (cancel) {
      item.text = originalText;
      item.runs=[{text:originalText}];
    } else if (!item.text?.trim()) {
      const index = items.findIndex(layer => layer.id === item.id);
      if (index >= 0) items.splice(index, 1);
      if (selectedId === item.id) selectedId = null;
    }
    element.remove();
    if (!cancel && (item.text !== originalText || !item.text?.trim())) saveHistory();
    renderAll();
  };
  const startInlineTextEdit = item => {
    if (!item || item.type !== "text" || item.locked || inlineTextEditor) return;
    selectedId = item.id;
    renderAll();
    const board = $(".canvas-board", root);
    const boardRect = board.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    const scaleX = canvasRect.width / W;
    const scaleY = canvasRect.height / H;
    const offsetX = canvasRect.left - boardRect.left;
    const offsetY = canvasRect.top - boardRect.top;
    const editor = doc.createElement("div");
    const layout = textLayout(item);
    const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
    const renderRuns = () => textRuns(item).map(run => {
      const gradient = run.gradient ? ` data-gradient="${escapeHtml(JSON.stringify(run.gradient))}"` : "";
      const color = run.color ? ` data-color="${escapeHtml(run.color)}"` : "";
      const bold = run.bold === undefined ? "" : ` data-bold="${run.bold}"`;
      const italic = run.italic === undefined ? "" : ` data-italic="${run.italic}"`;
      const style = [run.color ? `color:${run.color}` : "",run.bold ? "font-weight:700" : run.bold === false ? "font-weight:400" : "",run.italic ? "font-style:italic" : run.italic === false ? "font-style:normal" : ""].filter(Boolean).join(";");
      return `<span${gradient}${color}${bold}${italic}${style ? ` style="${style}"` : ""}>${escapeHtml(run.text).replace(/\n/g,"<br>")}</span>`;
    }).join("");
    const syncEditorModel = () => {
      const runs = [];
      const append = (value,style) => {
        if (!value) return;
        const previous = runs.at(-1);
        if (previous && JSON.stringify(Object.fromEntries(Object.entries(previous).filter(([key])=>key!=="text"))) === JSON.stringify(style)) previous.text += value;
        else runs.push({...style,text:value});
      };
      const appendNewline = style => append("\n",style);
      const walk = (node, inherited = {}) => {
        if (node.nodeType === Node.TEXT_NODE) { append(node.nodeValue,inherited); return; }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        if (node.tagName === "BR") { appendNewline(inherited); return; }
        const isBlock = ["DIV","P"].includes(node.tagName);
        const startsWithBreak = node.firstChild?.nodeType === Node.ELEMENT_NODE && node.firstChild.tagName === "BR";
        if (isBlock && runs.length && !runs.at(-1).text.endsWith("\n") && !startsWithBreak) appendNewline(inherited);
        const style = {...inherited};
        if (node.dataset?.color) style.color = node.dataset.color;
        if (node.dataset?.gradient) { try { style.gradient = JSON.parse(node.dataset.gradient); } catch {} }
        if (node.dataset?.bold !== undefined) style.bold = node.dataset.bold === "true";
        else if (["B","STRONG"].includes(node.tagName) || Number.parseInt(node.style.fontWeight,10)>=600) style.bold = true;
        if (node.dataset?.italic !== undefined) style.italic = node.dataset.italic === "true";
        else if (["I","EM"].includes(node.tagName) || node.style.fontStyle === "italic") style.italic = true;
        for (const child of node.childNodes) walk(child,style);
      };
      for (const child of editor.childNodes) walk(child,{});
      item.runs = runs.length ? runs : [{text:""}];
      item.text = runs.map(run=>run.text).join("");
      const nextLayout = textLayout(item);
      editor.style.width = `${Math.max(48,nextLayout.width+8)*scaleX}px`;
      editor.style.height = editor.style.minHeight = `${nextLayout.height*scaleY}px`;
      editor.style.lineHeight = `${nextLayout.lineHeight*scaleY}px`;
      draw();
    };
    editor.className = "canvas-inline-text-editor";
    editor.contentEditable = "true";
    editor.setAttribute("role","textbox");
    editor.setAttribute("aria-label","テキストをその場で編集");
    editor.setAttribute("aria-multiline","true");
    editor.spellcheck = false;
    editor.innerHTML = renderRuns();
    Object.assign(editor.style, {
      position:"absolute",
      left:`${offsetX+item.x*scaleX}px`,
      top:`${offsetY+item.y*scaleY}px`,
      width:`${Math.max(48,layout.width+8)*scaleX}px`,
      height:`${layout.height*scaleY}px`,
      minHeight:`${layout.height*scaleY}px`,
      font:`${textFontStyle(item)} ${textFontWeight(item)} ${item.size*scaleY}px ${item.fontFamily||"system-ui, sans-serif"}`,
      lineHeight:`${layout.lineHeight*scaleY}px`,
      color:item.color||"#17212b"
    });
    board.append(editor);
    inlineTextEditor = {element:editor,item,originalText:item.text||"",sync:syncEditorModel};
    editor.addEventListener("input",syncEditorModel,{signal});
    editor.addEventListener("keydown",event => {
      if (event.key==="Enter" && !event.shiftKey) {
        event.preventDefault();
        editor.blur();
      } else if (event.key==="Enter" && event.shiftKey) {
        event.preventDefault();
        editor.focus();
        const selection=window.getSelection();
        if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) {
          const range=doc.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          selection?.removeAllRanges();
          selection?.addRange(range);
        }
        doc.execCommand("insertLineBreak",false);
        syncEditorModel();
      } else if (event.key==="Escape") {
        event.preventDefault();
        finishInlineTextEdit(true);
      }
    },{signal});
    editor.addEventListener("blur",()=>{if(inlineTextEditor?.element===editor)finishInlineTextEdit();},{signal});
    editor.focus();
    const selection=window.getSelection();
    const range=doc.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  canvas.addEventListener("dblclick", event => {
    const item = hitTest(toPoint(event));
    if (item?.type === "text") {
      event.preventDefault();
      event.stopPropagation();
      startInlineTextEdit(item);
    }
  }, {signal});

  const hitTest = point => {
    for (let i=items.length-1;i>=0;i--) {
      const item=items[i];
      if (!item.visible) continue;
      const b=bounds(item);
      if (point.x>=b.x-5 && point.x<=b.x+b.width+5 && point.y>=b.y-5 && point.y<=b.y+b.height+5) return item;
    }
    return null;
  };

  const contextMenu = doc.createElement("div");
  contextMenu.className = "editor-context-menu";
  contextMenu.setAttribute("role", "menu");
  contextMenu.setAttribute("aria-label", "編集メニュー");
  contextMenu.hidden = true;
  root.append(contextMenu);

  const closeContextMenu = () => {
    contextMenu.hidden = true;
    contextMenu.replaceChildren();
  };
  const addMenuItem = (label, action, options = {}) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "editor-context-item nostyle" + (options.danger ? " is-danger" : "");
    button.setAttribute("role", "menuitem");
    button.textContent = label;
    button.disabled = !!options.disabled;
    button.addEventListener("click", () => {
      closeContextMenu();
      action();
    }, {signal});
    contextMenu.append(button);
  };
  const addMenuSeparator = () => {
    const separator = doc.createElement("div");
    separator.className = "editor-context-separator";
    separator.setAttribute("role", "separator");
    contextMenu.append(separator);
  };
  const showContextMenu = (event, item = null) => {
    event.preventDefault();
    if (item) {
      if (!selectedIds.has(item.id)) selectItem(item);
      else selectedId = item.id;
      renderAll();
    } else {
      selectedId = null;
      selectedIds.clear();
      renderAll();
    }
    contextMenu.replaceChildren();
    if (!item) {
      addMenuItem("テキストを追加", () => addItem({
        type:"text",name:"テキスト",text:"テキスト",x:100,y:100,size:54,color:"#17212b",weight:400
      }));
      addMenuItem("長方形を追加", () => addItem({
        type:"rect",name:"長方形",x:120,y:120,width:260,height:150,color:"#16845b"
      }));
    } else {
      const index = items.findIndex(layer => layer.id === item.id);
      if (selectedIds.size > 1 && !item.groupId) addMenuItem("グループ化", groupSelected);
      if (item.groupId) addMenuItem("グループ解除", ungroupSelected);
      addMenuSeparator();
      addMenuItem("複製", duplicateSelected, {disabled:item.locked});
      addMenuSeparator();
      addMenuItem("最前面へ移動", () => moveLayer(item.id, items.length - 1), {disabled:index === items.length - 1});
      addMenuItem("前面へ移動", () => moveLayer(item.id, index + 1), {disabled:index === items.length - 1});
      addMenuItem("背面へ移動", () => moveLayer(item.id, index - 1), {disabled:index === 0});
      addMenuItem("最背面へ移動", () => moveLayer(item.id, 0), {disabled:index === 0});
      addMenuSeparator();
      addMenuItem(item.locked ? "ロック解除" : "ロック", () => {
        item.locked = !item.locked;
        saveHistory();
        renderAll();
      });
      addMenuItem("プロパティを表示", () => setPanelVisible("properties", true));
      addMenuSeparator();
      addMenuItem("削除", deleteSelected, {danger:true,disabled:item.locked});
    }
    contextMenu.hidden = false;
    const margin = 8;
    const menuWidth = contextMenu.offsetWidth;
    const menuHeight = contextMenu.offsetHeight;
    contextMenu.style.left = Math.max(margin, Math.min(event.clientX, window.innerWidth - menuWidth - margin)) + "px";
    contextMenu.style.top = Math.max(margin, Math.min(event.clientY, window.innerHeight - menuHeight - margin)) + "px";
    contextMenu.querySelector("button:not(:disabled)")?.focus();
  };
  const moveLayer = (id, targetIndex) => {
    const item=items.find(layer=>layer.id===id);
    if(!item) return;
    const moving=item.groupId ? items.filter(layer=>layer.groupId===item.groupId) : [item];
    const movingIds=new Set(moving.map(layer=>layer.id));
    const remaining=items.filter(layer=>!movingIds.has(layer.id));
    const originalIndex=items.findIndex(layer=>layer.id===id);
    const beforeCount=items.slice(0,originalIndex).filter(layer=>!movingIds.has(layer.id)).length;
    let insertAt=Math.max(0,Math.min(targetIndex>=originalIndex ? targetIndex-moving.length+1 : targetIndex,remaining.length));
    if(targetIndex===originalIndex) return;
    remaining.splice(insertAt,0,...moving);
    items.splice(0,items.length,...remaining);
    selectedId=id;
    selectedIds=new Set(moving.map(layer=>layer.id));
    saveHistory();
    renderAll();
  };
  canvas.addEventListener("contextmenu", event => {
    const point = toPoint(event);
    showContextMenu(event, hitTest(point));
  }, {signal});
  root.addEventListener("pointerdown", event => {
    if (!contextMenu.hidden && !contextMenu.contains(event.target)) closeContextMenu();
  }, {signal});
  root.addEventListener("keydown", event => {
    if (!contextMenu.hidden && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeContextMenu();
    }
  }, {capture:true,signal});


  const getSelectionBounds = ids => {
    const selectedItems = items.filter(item => ids.has(item.id) && item.visible);
    if (!selectedItems.length) return null;
    const rects = selectedItems.map(bounds);
    const left = Math.min(...rects.map(rect => rect.x));
    const top = Math.min(...rects.map(rect => rect.y));
    const right = Math.max(...rects.map(rect => rect.x + rect.width));
    const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
    return {x:left,y:top,width:right-left,height:bottom-top};
  };

  const unionBounds = rects => ({
    x: Math.min(...rects.map(rect => rect.x)),
    y: Math.min(...rects.map(rect => rect.y)),
    width: Math.max(...rects.map(rect => rect.x + rect.width)) - Math.min(...rects.map(rect => rect.x)),
    height: Math.max(...rects.map(rect => rect.y + rect.height)) - Math.min(...rects.map(rect => rect.y))
  });

  const findAlignment = (movingBounds, movingIds) => {
    const rect = canvas.getBoundingClientRect();
    const thresholdX = 8 * W / Math.max(1, rect.width);
    const thresholdY = 8 * H / Math.max(1, rect.height);
    const targetsX = [0, W / 2, W];
    const targetsY = [0, H / 2, H];
    for (const item of items) {
      if (!item.visible || movingIds.has(item.id)) continue;
      const b = bounds(item);
      targetsX.push(b.x, b.x + b.width / 2, b.x + b.width);
      targetsY.push(b.y, b.y + b.height / 2, b.y + b.height);
    }
    const sourceX = [movingBounds.x, movingBounds.x + movingBounds.width / 2, movingBounds.x + movingBounds.width];
    const sourceY = [movingBounds.y, movingBounds.y + movingBounds.height / 2, movingBounds.y + movingBounds.height];
    const best = {x: 0, y: 0, guideX: null, guideY: null, distanceX: Infinity, distanceY: Infinity};
    for (const source of sourceX) for (const target of targetsX) {
      const delta = target - source, distance = Math.abs(delta);
      if (distance <= thresholdX && distance < best.distanceX) {
        best.x = delta; best.guideX = target; best.distanceX = distance;
      }
    }
    for (const source of sourceY) for (const target of targetsY) {
      const delta = target - source, distance = Math.abs(delta);
      if (distance <= thresholdY && distance < best.distanceY) {
        best.y = delta; best.guideY = target; best.distanceY = distance;
      }
    }
    return best;
  };

  const activePointers = new Map();
  let pinchGesture = null;
  canvas.addEventListener("pointerdown",event => {
    if (event.button !== 0) return;
    activePointers.set(event.pointerId, {x:event.clientX,y:event.clientY});
    if (activePointers.size === 2) {
      gesture = null;
      const points = [...activePointers.values()];
      const centerX = (points[0].x+points[1].x)/2;
      const centerY = (points[0].y+points[1].y)/2;
      const boardRect = canvasBoard.getBoundingClientRect();
      pinchGesture = {
        distance: Math.hypot(points[1].x-points[0].x, points[1].y-points[0].y),
        zoom,
        anchorX: (centerX-boardRect.left)/zoom,
        anchorY: (centerY-boardRect.top)/zoom
      };
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (pinchGesture) return;
    const point=toPoint(event);
    if(activeTool==="freehand"){
      const item={type:"path",name:"フリーハンド",path:"M "+point.x+" "+point.y,color:null,stroke:"#16845b",strokeWidth:4,x:0,y:0,width:W,height:H,pathBounds:{x:0,y:0,width:W,height:H},visible:true,locked:false,opacity:1};
      item.id=makeId();items.push(item);selectedId=item.id;selectedIds=new Set([item.id]);
      gesture={kind:"freehand",item,points:[point]};
      canvas.setPointerCapture(event.pointerId);renderAll();return;
    }
    if(activeTool==="rect" || activeTool==="ellipse"){
      const item={
        type:activeTool==="rect"?"rect":"ellipse",
        name:activeTool==="rect"?"長方形":"楕円",
        x:point.x,y:point.y,width:1,height:1,color:"#16845b",visible:true,locked:false,opacity:1
      };
      item.id=makeId();items.push(item);selectedId=item.id;selectedIds=new Set([item.id]);
      gesture={kind:"shape",item,startX:point.x,startY:point.y,changed:false};
      canvas.setPointerCapture(event.pointerId);renderAll();return;
    }
    const hit=hitTest(point), active=selected();
    const selectedItems = [...selectedIds].map(id => items.find(item => item.id === id)).filter(Boolean);
    const selectionBounds = selectedIds.size > 1 ? getSelectionBounds(selectedIds) : null;
    if (!event.shiftKey && selectedItems.length > 1 && selectionBounds &&
        Math.abs(point.x-(selectionBounds.x+selectionBounds.width))<16 &&
        Math.abs(point.y-(selectionBounds.y+selectionBounds.height))<16 &&
        selectedItems.some(item => !item.locked)) {
      const origins = selectedItems.filter(item => !item.locked).map(item => ({
        id:item.id,x:item.x,y:item.y,width:item.width,height:item.height,size:item.size,strokeWidth:item.strokeWidth,flipX:!!item.flipX,flipY:!!item.flipY,
        bounds:bounds(item)
      }));
      gesture = {
        kind:"resize-group",startX:point.x,startY:point.y,
        bounds:selectionBounds,origins,
        aspectRatio:selectionBounds.width / Math.max(1,selectionBounds.height)
      };
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    if (hit && active && hit.id === active.id && !event.shiftKey && selectedIds.size <= 1 && !active.locked) {
      const b=bounds(active);
      if (Math.abs(point.x-(b.x+b.width))<16 && Math.abs(point.y-(b.y+b.height))<16) {
        const width=active.width || b.width, height=active.height || b.height;
        gesture={kind:"resize",id:active.id,startX:point.x,startY:point.y,width,height,aspectRatio:width/height,size:active.size,strokeWidth:active.strokeWidth};
        canvas.setPointerCapture(event.pointerId); return;
      }
    }
    if (hit) {
      selectItem(hit,event.shiftKey);
      const movable=[...selectedIds].map(id=>items.find(layer=>layer.id===id)).filter(item=>item && !item.locked);
      gesture=!event.shiftKey && movable.length ? {kind:"move-group",startX:point.x,startY:point.y,origins:movable.map(item=>({id:item.id,x:item.x,y:item.y,bounds:bounds(item)})),changed:false} : null;
    } else {
      gesture={kind:"select",startX:point.x,startY:point.y,currentX:point.x,currentY:point.y,baseSelection:event.shiftKey?new Set(selectedIds):new Set()};
      if (!event.shiftKey) { selectedIds.clear(); selectedId=null; }
    }
    canvas.setPointerCapture(event.pointerId);
    renderAll();
  },{signal});

  canvas.addEventListener("pointermove",event => {
    if (activePointers.has(event.pointerId)) activePointers.set(event.pointerId, {x:event.clientX,y:event.clientY});
    if (pinchGesture && activePointers.size >= 2) {
      const points = [...activePointers.values()];
      const distance = Math.hypot(points[1].x-points[0].x, points[1].y-points[0].y);
      const centerX = (points[0].x+points[1].x)/2;
      const centerY = (points[0].y+points[1].y)/2;
      setZoom(pinchGesture.zoom * distance / Math.max(1, pinchGesture.distance));

      // Keep the canvas point initially touched by the midpoint under the moving midpoint.
      const stageRect = canvasStage.getBoundingClientRect();
      const stageStyle = getComputedStyle(canvasStage);
      const paddingLeft = parseFloat(stageStyle.paddingLeft) || 0;
      const paddingTop = parseFloat(stageStyle.paddingTop) || 0;
      const boardX = pinchGesture.anchorX * zoom;
      const boardY = pinchGesture.anchorY * zoom;
      canvasStage.scrollLeft = Math.max(0, boardX - (centerX-stageRect.left-paddingLeft));
      canvasStage.scrollTop = Math.max(0, boardY - (centerY-stageRect.top-paddingTop));
      event.preventDefault();
      return;
    }
    if (!gesture || pinchGesture) return;
    const point=toPoint(event);
    if(gesture.kind==="freehand"){
      gesture.points.push(point);
      gesture.item.path="M "+gesture.points.map(p=>p.x+" "+p.y).join(" L ");
      draw();return;
    }
    if(gesture.kind==="shape"){
      let dx=point.x-gesture.startX,dy=point.y-gesture.startY;
      if(event.shiftKey){
        const size=Math.max(Math.abs(dx),Math.abs(dy));
        dx=Math.sign(dx||1)*size;dy=Math.sign(dy||1)*size;
      }
      gesture.item.x=Math.min(gesture.startX,gesture.startX+dx);
      gesture.item.y=Math.min(gesture.startY,gesture.startY+dy);
      gesture.item.width=Math.max(1,Math.abs(dx));
      gesture.item.height=Math.max(1,Math.abs(dy));
      gesture.changed=Math.abs(dx)>2&&Math.abs(dy)>2;
      draw();return;
    }
    if (gesture.kind==="select") {
      alignmentGuides = null;
      gesture.currentX=point.x; gesture.currentY=point.y;
      const left=Math.min(gesture.startX,point.x),right=Math.max(gesture.startX,point.x);
      const top=Math.min(gesture.startY,point.y),bottom=Math.max(gesture.startY,point.y);
      selectedIds=new Set(gesture.baseSelection);
      for (const layer of items) {
        if (!layer.visible) continue;
        const b=bounds(layer);
        if (b.x<=right && b.x+b.width>=left && b.y<=bottom && b.y+b.height>=top) {
          if (layer.groupId) {
            for (const member of items) {
              if (member.groupId === layer.groupId) selectedIds.add(member.id);
            }
          } else {
            selectedIds.add(layer.id);
          }
        }
      }
      selectedId=[...selectedIds].at(-1) ?? null; draw(); return;
    }
    if (gesture.kind==="move-group") {
      const dx=point.x-gesture.startX,dy=point.y-gesture.startY;
      const movingIds = new Set(gesture.origins.map(origin => origin.id));
      const initialBounds = unionBounds(gesture.origins.map(origin => origin.bounds));
      const proposedBounds = {...initialBounds,x:initialBounds.x+dx,y:initialBounds.y+dy};
      const alignment = event.shiftKey
        ? {x:0,y:0,guideX:null,guideY:null}
        : findAlignment(proposedBounds,movingIds);
      alignmentGuides = event.shiftKey ? null : {x:alignment.guideX,y:alignment.guideY};
      for (const origin of gesture.origins) {
        const item=items.find(layer=>layer.id===origin.id);
        if (item) { item.x=origin.x+dx+alignment.x; item.y=origin.y+dy+alignment.y; }
      }
    } else if (gesture.kind==="resize-group") {
      alignmentGuides = null;
      const dx=point.x-gesture.startX,dy=point.y-gesture.startY;
      let rawX=(gesture.bounds.width+dx)/Math.max(1,gesture.bounds.width);
      let rawY=(gesture.bounds.height+dy)/Math.max(1,gesture.bounds.height);
      const preserveAspectRatio=event.shiftKey?!preserveAspectRatioByDefault:preserveAspectRatioByDefault;
      if (preserveAspectRatio) {
        const raw=Math.abs(dx/Math.max(1,gesture.bounds.width)) >= Math.abs(dy/Math.max(1,gesture.bounds.height)) ? rawX : rawY;
        rawX=rawY=raw;
      }
      const scaleX=Math.sign(rawX || 1)*Math.max(.02,Math.abs(rawX));
      const scaleY=Math.sign(rawY || 1)*Math.max(.02,Math.abs(rawY));
      for (const origin of gesture.origins) {
        const item=items.find(layer=>layer.id===origin.id);
        if (!item) continue;
        const b=origin.bounds;
        const mappedX=gesture.bounds.x+(b.x-gesture.bounds.x)*scaleX;
        const mappedY=gesture.bounds.y+(b.y-gesture.bounds.y)*scaleY;
        item.x=scaleX<0 ? mappedX-b.width*Math.abs(scaleX) : mappedX;
        item.y=scaleY<0 ? mappedY-b.height*Math.abs(scaleY) : mappedY;
        item.flipX=!!origin.flipX !== (scaleX<0);
        item.flipY=!!origin.flipY !== (scaleY<0);
        const strokeScale = item.type==="text"
          ? Math.abs(scaleY)
          : (Math.abs(scaleX)+Math.abs(scaleY))/2;
        if (item.type==="text") {
          item.size=Math.max(12,Math.min(180,origin.size*strokeScale));
        } else {
          item.width=Math.max(12,origin.width*Math.abs(scaleX));
          item.height=Math.max(12,origin.height*Math.abs(scaleY));
        }
        if (origin.strokeWidth != null) item.strokeWidth=origin.strokeWidth*strokeScale;
      }
    } else {
      alignmentGuides = null;
      const item=items.find(layer=>layer.id===gesture.id);
      if (!item) return;
      const dx=point.x-gesture.startX,dy=point.y-gesture.startY;
      if (item.type==="text") {
        item.size=Math.max(12,Math.min(180,gesture.size+dy*.35));
        if (gesture.strokeWidth != null) item.strokeWidth=gesture.strokeWidth*(item.size/Math.max(1,gesture.size));
      } else {
        const width=Math.max(12,gesture.width+dx),height=Math.max(12,gesture.height+dy);
        const preserveAspectRatio=event.shiftKey?!preserveAspectRatioByDefault:preserveAspectRatioByDefault;
        if (preserveAspectRatio) {
          if (Math.abs(dx/gesture.width)>=Math.abs(dy/gesture.height)) { item.width=width; item.height=Math.max(12,width/gesture.aspectRatio); }
          else { item.height=height; item.width=Math.max(12,height*gesture.aspectRatio); }
        } else { item.width=width; item.height=height; }
        if (gesture.strokeWidth != null) {
          const scale=(Math.abs(item.width/gesture.width)+Math.abs(item.height/gesture.height))/2;
          item.strokeWidth=gesture.strokeWidth*scale;
        }
      }
    }
    gesture.changed=true; draw();
  },{signal});

  const finishGesture=event=>{
    if (event?.pointerId !== undefined) activePointers.delete(event.pointerId);
    if (pinchGesture) {
      if (activePointers.size < 2) pinchGesture = null;
      gesture = null;
      alignmentGuides = null;
      return;
    }
    if (gesture?.kind==="select") { gesture=null; alignmentGuides=null; renderAll(); return; }
    if (gesture?.kind==="freehand") {
      const points=gesture.points;
      if(points.length<2) items.splice(items.indexOf(gesture.item),1);
      else {
        const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
        const left=Math.min(...xs),top=Math.min(...ys),right=Math.max(...xs),bottom=Math.max(...ys);
        gesture.item.path="M "+points.map(p=>(p.x-left)+" "+(p.y-top)).join(" L ");
        gesture.item.x=left;gesture.item.y=top;
        gesture.item.width=Math.max(1,right-left);gesture.item.height=Math.max(1,bottom-top);
        gesture.item.pathBounds={x:0,y:0,width:gesture.item.width,height:gesture.item.height};
      }
      gesture=null;saveHistory();renderAll();alignmentGuides=null;return;
    }
    if (gesture?.kind==="shape") {
      if(gesture.changed) saveHistory();
      else {
        items.splice(items.findIndex(item=>item.id===gesture.item.id),1);
        selectedId=null;selectedIds.clear();
      }
      gesture=null;renderAll();alignmentGuides=null;return;
    }
    if (gesture?.changed) { saveHistory(); renderAll(); }
    gesture=null;
    alignmentGuides=null;
    draw();
  };
  canvas.addEventListener("pointerup",finishGesture,{signal});
  canvas.addEventListener("pointercancel",finishGesture,{signal});

  const fileToDataURL = file => new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=reject;
    reader.readAsDataURL(file);
  });

  $id("image-file").addEventListener("change",async event=>{
    const file=event.target.files?.[0];
    if(!file) return;
    if(!file.type.startsWith("image/")&&!file.name.toLowerCase().endsWith(".svg")){setStatus("画像またはSVGファイルを選択してください");return;}
    try{
      if(file.type==="image/svg+xml"||file.name.toLowerCase().endsWith(".svg")) await importSvgFile(file);
      else{
        const src=await fileToDataURL(file),image=await getImage(src);
        const scale=Math.min(700/image.width,500/image.height,1);
        addItem({type:"image",name:file.name.replace(/\\.[^.]+$/,"")||"画像",src,image,x:250,y:125,width:image.width*scale,height:image.height*scale});
        setStatus("画像を追加しました");
      }
    }catch{setStatus("画像またはSVGを読み込めませんでした");}
    event.target.value="";
  },{signal});

  $id("select-tool").addEventListener("click",()=>setStatus("選択ツール：クリックで選択、ドラッグで範囲選択"),{signal});
  $id("group-items").addEventListener("click",groupSelected,{signal});
  $id("ungroup-items").addEventListener("click",ungroupSelected,{signal});
  $id("add-text").addEventListener("click",()=>{
    addItem({type:"text",name:"テキスト",text:"テキスト",x:100,y:100,size:54,color:"#17212b",weight:400});
    $id("property-text").focus();
    $id("property-text").select();
  },{signal});
  const toolButtons={select:$id("select-tool"),rect:$id("add-rect"),ellipse:$id("ellipse-tool"),freehand:$id("freehand-tool")};
  $id("add-rect").addEventListener("click",()=>{activeTool="rect";updateToolButtons();setStatus("長方形：ドラッグしてサイズを指定 · Shiftで正方形");},{signal});
  const updateToolButtons=()=>{
    for(const [name,button] of Object.entries(toolButtons)){
      button.classList.toggle("is-active",activeTool===name);
      button.setAttribute("aria-pressed",String(activeTool===name));
    }
  };
  $id("select-tool").addEventListener("click",()=>{activeTool="select";updateToolButtons();setStatus("選択ツール");},{signal});
  $id("freehand-tool").addEventListener("click",()=>{activeTool="freehand";updateToolButtons();setStatus("フリーハンド：ドラッグして描画");},{signal});
  $id("ellipse-tool").addEventListener("click",()=>{activeTool="ellipse";updateToolButtons();setStatus("楕円：ドラッグしてサイズを指定 · Shiftで正円");},{signal});
  $id("delete-item").addEventListener("click",deleteSelected,{signal});

  const bindProperty=(id,property,convert=value=>value)=>{
    $id(id).addEventListener("input",event=>{
      const item=selected();
      if(!item || item.locked) return;
      item[property]=convert(event.target.value);
      draw();
    },{signal});
    $id(id).addEventListener("change",()=>saveHistory(),{signal});
  };
  bindProperty("property-name","name");
  const textField=$id("property-text");
  const selectionInfo=$id("text-selection-info");
  const updateTextSelectionInfo=()=>{
    const item=selected();
    if(!item || item.type!=="text"){selectionInfo.textContent="文字を選択すると、選択範囲に書式を適用できます。";return;}
    const start=textField.selectionStart||0,end=textField.selectionEnd||0;
    const chosen=item.text.slice(start,end);
    selectionInfo.textContent=chosen
      ? `選択中の文字: '${chosen}' - (${item.name||"テキスト"})`
      : `選択中の文字: なし - (${item.name||"テキスト"})（書式はレイヤー全体に適用）`;
  };
  const applyTextFormatting=(property,value,field=textField,target=selected())=>{
    const item=target;
    if(!item || item.type!=="text" || item.locked) return;
    const start=field.selectionStart||0,end=field.selectionEnd||0;
    if(start<end) splitTextRuns(item,start,end,{[property]:value});
    else { item[property]=value; splitTextRuns(item,0,item.text.length,{[property]:value}); }
    saveHistory();renderAll();
    field.focus();
    field.setSelectionRange(start,end);
    updateTextSelectionInfo();
    updateProperties();
  };
  ["select","keyup","mouseup","click","input"].forEach(type=>textField.addEventListener(type,updateProperties,{signal}));
  bindProperty("property-text","text");
  textField.addEventListener("input",()=>{
    const item=selected();
    if(!item || item.type!=="text") return;
    item.runs=[{text:item.text}];
    updateTextSelectionInfo();
  },{signal});
  for (const [id,property] of [["property-bold","bold"],["property-italic","italic"]]) {
    $id(id).addEventListener("change",event=>applyTextFormatting(property,event.target.checked),{signal});
  }
  $id("property-color").addEventListener("input",event=>{
    const item=selected(); if(!item || item.locked || item.type==="image") return;
    const start=textField.selectionStart||0,end=textField.selectionEnd||0;
    if(item.type==="text") {
      if(start<end) splitTextRuns(item,start,end,{color:event.target.value,gradient:{enabled:false}});
      else { item.color=event.target.value; splitTextRuns(item,0,item.text.length,{color:event.target.value,gradient:{enabled:false}}); }
    } else item.color=event.target.value;
    draw();
  },{signal});
  $id("property-color").addEventListener("change",()=>{saveHistory();renderAll();},{signal});
  $id("property-background-color").addEventListener("input",event=>{const item=selected();if(!item||item.locked||item.type!=="text")return;item.backgroundColor=event.target.value;draw();},{signal});
  $id("property-background-color").addEventListener("change",()=>saveHistory(),{signal});
  $id("property-background-enabled").addEventListener("change",event=>{const item=selected();if(!item||item.locked||item.type!=="text")return;item.backgroundEnabled=event.target.checked;saveHistory();renderAll();},{signal});
  $id("property-stroke-color").addEventListener("input",event=>{const item=selected();if(!item||item.locked)return;item.stroke=event.target.value;draw();},{signal});
  $id("property-stroke-color").addEventListener("change",()=>saveHistory(),{signal});
  $id("property-stroke-width").addEventListener("input",event=>{const item=selected();if(!item||item.locked)return;item.strokeWidth=Number(event.target.value);$id("property-stroke-width-value").textContent=`${item.strokeWidth} px`;draw();},{signal});
  $id("property-stroke-width").addEventListener("change",()=>saveHistory(),{signal});
  $id("property-gradient").addEventListener("change",event=>{
    const item=selected(); if(!item || item.locked || item.type==="image") return;
    const start=textField.selectionStart||0,end=textField.selectionEnd||0;
    const gradient={...(item.gradient||{}),enabled:event.target.checked,color:item.gradient?.color||"#ffffff",angle:item.gradient?.angle??0};
    if(item.type==="text") {
      if(start<end) splitTextRuns(item,start,end,{gradient});
      else { item.gradient=gradient; splitTextRuns(item,0,item.text.length,{gradient}); }
    } else item.gradient=gradient;
    saveHistory(); renderAll();
  },{signal});
  $id("property-gradient-color").addEventListener("input",event=>{
    const item=selected(); if(!item || item.locked) return;
    const start=textField.selectionStart||0,end=textField.selectionEnd||0;
    if(item.type==="text") {
      const gradient={...(item.gradient||{}),enabled:true,color:event.target.value,angle:item.gradient?.angle??0};
      if(start<end) splitTextRuns(item,start,end,{gradient});
      else { item.gradient=gradient; splitTextRuns(item,0,item.text.length,{gradient}); }
    } else if(item.gradient?.enabled) item.gradient.color=event.target.value;
    draw();
  },{signal});
  $id("property-gradient-color").addEventListener("change",()=>saveHistory(),{signal});
  $id("property-gradient-direction").addEventListener("change",event=>{
    const item=selected(); if(!item || item.locked || event.target.value==="custom") return;
    const angle=Number(event.target.value),start=textField.selectionStart||0,end=textField.selectionEnd||0;
    if(item.type==="text") {
      const gradient={...(item.gradient||{}),enabled:true,angle};
      if(start<end) splitTextRuns(item,start,end,{gradient});
      else { item.gradient=gradient; splitTextRuns(item,0,item.text.length,{gradient}); }
    } else if(item.gradient?.enabled) item.gradient.angle=angle;
    $id("property-gradient-angle").value=String(angle);
    $id("property-gradient-angle-value").textContent=`${angle}°`;
    saveHistory(); renderAll();
  },{signal});
  $id("property-gradient-angle").addEventListener("input",event=>{
    const item=selected(); if(!item || item.locked) return;
    const angle=Number(event.target.value),start=textField.selectionStart||0,end=textField.selectionEnd||0;
    if(item.type==="text") {
      const gradient={...(item.gradient||{}),enabled:true,angle};
      if(start<end) splitTextRuns(item,start,end,{gradient});
      else { item.gradient=gradient; splitTextRuns(item,0,item.text.length,{gradient}); }
    } else if(item.gradient?.enabled) item.gradient.angle=angle;
    $id("property-gradient-angle-value").textContent=`${angle}°`;
    $id("property-gradient-direction").value=[0,45,90,135,180,225,270,315].includes(angle)?String(angle):"custom";
    draw();
  },{signal});
  $id("property-gradient-angle").addEventListener("change",()=>saveHistory(),{signal});
  $id("background-color").addEventListener("input",event=>{
    backgroundColor=event.target.value; draw();
  },{signal});
  $id("background-color").addEventListener("change",()=>{saveHistory();renderAll();},{signal});
  bindProperty("property-size","size",Number);
  bindProperty("property-opacity","opacity",value=>Number(value)/100);

  const fullscreenButton=$id("editor-fullscreen");
  const syncFullscreenButton=()=>{
    const active=doc.fullscreenElement===root;
    fullscreenButton.innerHTML=active?'<i data-lucide="minimize-2"></i>':'<i data-lucide="maximize-2"></i>';
    fullscreenButton.title=active?"全画面を終了":"全画面表示";
    fullscreenButton.setAttribute("aria-label",fullscreenButton.title);
    createIcons?.({ icons: lucideIcons, root });
  };
  fullscreenButton.addEventListener("click",async()=>{
    try {
      if(doc.fullscreenElement===root) await doc.exitFullscreen();
      else if(!doc.fullscreenElement) await root.requestFullscreen();
    } catch { setStatus("全画面表示に切り替えられませんでした"); }
  },{signal});
  doc.addEventListener("fullscreenchange",syncFullscreenButton,{signal});
  $id("editor-undo").addEventListener("click",()=>restore(historyIndex-1),{signal});
  $id("editor-redo").addEventListener("click",()=>restore(historyIndex+1),{signal});
  const isEditingField = target => target?.isContentEditable || ["INPUT","TEXTAREA","SELECT"].includes(target?.tagName);
  function groupSelected() {
    const selectedLayers = items.filter(item => selectedIds.has(item.id));
    if (selectedLayers.length < 2 || selectedLayers.some(item => item.groupId)) return;
    const groupId = "group-" + nextId++;
    for (const item of selectedLayers) item.groupId = groupId;
    selectedId = selectedLayers[0].id;
    selectedIds = new Set(selectedLayers.map(item => item.id));
    saveHistory(); renderAll(); setStatus(`${selectedLayers.length}個のレイヤーをグループ化しました`);
  }
  function ungroupSelected() {
    const groupIds = new Set([...selectedIds].map(id => items.find(item => item.id === id)?.groupId).filter(Boolean));
    if (!groupIds.size) return;
    for (const item of items) if (groupIds.has(item.groupId)) delete item.groupId;
    saveHistory(); renderAll(); setStatus("グループを解除しました");
  }
  function deleteSelected() {
    const targets=selectedIds.size?selectedIds:new Set(selectedId?[selectedId]:[]);
    if (!targets.size) return;
    for (let i=items.length-1;i>=0;i--) if (targets.has(items[i].id) && !items[i].locked) items.splice(i,1);
    selectedIds.clear(); selectedId=null; saveHistory(); renderAll();
  }
  const duplicateSelected = () => {
    const originals=items.filter(item=>selectedIds.has(item.id));
    if(!originals.length || originals.some(item=>item.locked)) return;
    const groupIds=new Map();
    const copies=originals.map(item=>{
      const copy={...item,id:makeId(),x:item.x+24,y:item.y+24,name:(item.name || labelFor(item))+" のコピー"};
      if(item.groupId) {
        if(!groupIds.has(item.groupId)) groupIds.set(item.groupId,"group-"+nextId++);
        copy.groupId=groupIds.get(item.groupId);
      }
      return copy;
    });
    items.push(...copies);
    selectedIds=new Set(copies.map(item=>item.id));
    selectedId=copies[0].id;
    saveHistory(); renderAll();
  };

  let clipboardLayers = [];
  root.addEventListener("copy",event=>{
    if(isEditingField(event.target)) return;
    const originals=items.filter(item=>selectedIds.has(item.id));
    if(!originals.length) return;
    clipboardLayers=originals.map(item=>({...item}));
    const payload=originals.map(({image,...item})=>item);
    try { event.clipboardData?.setData("application/x-usefultools-image-editor",JSON.stringify(payload)); } catch {}
    try { event.clipboardData?.setData("text/plain","UsefulTools Image Editor layers"); } catch {}
    event.preventDefault();
    setStatus(`${originals.length}個のレイヤーをコピーしました`);
  },{signal});
  const pasteLayerData = async layers => {
    if(!Array.isArray(layers) || !layers.length) return false;
    const groupIds=new Map(), copies=[];
    for(const source of layers) {
      const {image,...data}=source;
      const copy={...data,id:makeId(),x:(Number(data.x)||0)+24,y:(Number(data.y)||0)+24,locked:false,name:(data.name || labelFor(data))+" のコピー"};
      if(data.groupId) {
        if(!groupIds.has(data.groupId)) groupIds.set(data.groupId,"group-"+nextId++);
        copy.groupId=groupIds.get(data.groupId);
      }
      if(copy.src) {
        try { copy.image=image || await getImage(copy.src); } catch { continue; }
      } else if(image) copy.image=image;
      copies.push(copy);
    }
    if(!copies.length) return false;
    items.push(...copies);
    selectedIds=new Set(copies.map(item=>item.id));
    selectedId=copies[0].id;
    saveHistory(); renderAll();
    setStatus(`${copies.length}個のレイヤーを貼り付けました`);
    return true;
  };
  root.addEventListener("paste",async event=>{
    if(isEditingField(event.target)) return;
    const custom=event.clipboardData?.getData("application/x-usefultools-image-editor");
    if(custom) {
      event.preventDefault();
      try { await pasteLayerData(JSON.parse(custom)); } catch { setStatus("クリップボードのレイヤーを読み込めませんでした"); }
      return;
    }
    if(clipboardLayers.length && event.clipboardData?.getData("text/plain")==="UsefulTools Image Editor layers") {
      event.preventDefault();
      await pasteLayerData(clipboardLayers);
      return;
    }
    const imageItem=[...(event.clipboardData?.items || [])].find(item=>item.kind==="file" && item.type.startsWith("image/"));
    if(imageItem) {
      event.preventDefault();
      const file=imageItem.getAsFile();
      if(!file) return;
      const reader=new FileReader();
      reader.onload=async()=>{
        try {
          const src=String(reader.result), image=await getImage(src);
          const scale=Math.min(900/image.width,600/image.height,1);
          addItem({type:"image",name:"貼り付けた画像",src,image,x:(W-image.width*scale)/2,y:(H-image.height*scale)/2,width:image.width*scale,height:image.height*scale});
          setStatus("画像を貼り付けました");
        } catch { setStatus("クリップボードの画像を読み込めませんでした"); }
      };
      reader.readAsDataURL(file);
      return;
    }
    const text=event.clipboardData?.getData("text/plain")?.trim();
    if(text) {
      event.preventDefault();
      addItem({type:"text",name:"貼り付けたテキスト",text,x:80,y:80,size:48,color:"#16845b",weight:400});
    }
  },{signal});
  window.addEventListener("keydown",event=>{
    if (!root.isConnected) return;
    const eventPath = event.composedPath?.() || [];
    const target = eventPath[0] || event.target;
    const key=event.key.toLowerCase();
    const command=event.ctrlKey||event.metaKey;
    if(command && inlineTextEditor?.element===target && (key==="b" || key==="i")) {
      event.preventDefault();
      event.stopPropagation();
      doc.execCommand(key==="b"?"bold":"italic",false);
      inlineTextEditor.sync();
      return;
    }
    if (isEditingField(target)) return;
    if (command && key==="a") {
      event.preventDefault();
      selectedIds=new Set(items.filter(item=>item.visible).map(item=>item.id));
      selectedId=[...selectedIds].at(-1) ?? null;
      renderAll();
      return;
    }
    if (command && key==="z") {
      event.preventDefault();
      restore(event.shiftKey?historyIndex+1:historyIndex-1);
      return;
    }
    if (command && key==="s") {
      event.preventDefault();
      const link=doc.createElement("a");
      link.download="image.png"; link.href=exportPng(); link.click();
      setStatus("PNGを書き出しました");
      return;
    }
    if (command && key==="d") {
      event.preventDefault();
      duplicateSelected();
      return;
    }
    if (command && key==="g") {
      event.preventDefault();
      if (event.shiftKey) ungroupSelected(); else groupSelected();
      return;
    }
    if (command || event.altKey) return;
    if (["arrowup","arrowdown","arrowleft","arrowright"].includes(key)) {
      const movable=[...selectedIds]
        .map(id=>items.find(item=>item.id===id))
        .filter(item=>item && item.visible && !item.locked);
      if (!movable.length) return;
      event.preventDefault();
      if (event.repeat) return;
      const step=event.shiftKey?10:1;
      const dx=key==="arrowleft"?-step:key==="arrowright"?step:0;
      const dy=key==="arrowup"?-step:key==="arrowdown"?step:0;
      for (const item of movable) { item.x+=dx; item.y+=dy; }
      alignmentGuides=null;
      saveHistory();
      renderAll();
      return;
    }
    if (key==="delete" || key==="backspace") {
      event.preventDefault();
      deleteSelected();
    } else if (key==="escape") {
      if(gesture?.kind==="shape" || gesture?.kind==="freehand"){
        items.splice(items.findIndex(item=>item.id===gesture.item.id),1);
        gesture=null;alignmentGuides=null;renderAll();
        setStatus("描画をキャンセルしました");
      } else {
        selectedId=null; selectedIds.clear(); renderAll();
      }
    } else if (key==="v") {
      event.preventDefault();
      activeTool="select";
      updateToolButtons();
      setStatus("選択：クリックして選択、ドラッグして移動");
    } else if (key==="t") {
      event.preventDefault();
      addItem({type:"text",name:"テキスト",text:"テキスト",x:100,y:100,size:54,color:"#17212b",weight:400});
    } else if (key==="r") {
      event.preventDefault();
      activeTool="rect";updateToolButtons();
      setStatus("長方形：ドラッグしてサイズを指定 · Shiftで正方形");
    }
  },{signal});


  const escapeXml=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[char]));
  const exportSvg=()=>{
    const gradients=[];
    const content=items.filter(item=>item.visible).map((item,index)=>{
      const opacity=item.opacity??1;
      let fill=escapeXml(item.color||"#16845b");
      if(item.gradient?.enabled){
        const id="gradient-"+index,angle=(Number(item.gradient.angle)||0)*Math.PI/180,dx=Math.cos(angle)*50,dy=Math.sin(angle)*50;
        gradients.push(`<linearGradient id="${id}" x1="${50-dx}%" y1="${50-dy}%" x2="${50+dx}%" y2="${50+dy}%"><stop offset="0%" stop-color="${escapeXml(item.color||"#16845b")}"/><stop offset="100%" stop-color="${escapeXml(item.gradient.color||"#ffffff")}"/></linearGradient>`);
        fill=`url(#${id})`;
      }
      const group=item.groupId?` data-group="${escapeXml(item.groupId)}"`:"";
      const transform=item.flipX||item.flipY?` transform="translate(${item.x+(item.flipX?item.width:0)} ${item.y+(item.flipY?item.height:0)}) scale(${item.flipX?-1:1} ${item.flipY?-1:1}) translate(${item.flipX?-item.x:0} ${item.flipY?-item.y:0})"`:"";
      const common=`opacity="${opacity}"${group}${transform}`;
      const stroke=item.stroke&&item.strokeWidth>0?` stroke="${escapeXml(item.stroke)}" stroke-width="${item.strokeWidth}"`:"";
      if(item.type==="text"){
        const b=bounds(item),layout=textLayout(item);
        const bg=item.backgroundEnabled&&item.backgroundColor?`<rect x="${item.x}" y="${item.y}" width="${b.width}" height="${b.height}" fill="${escapeXml(item.backgroundColor)}" opacity="${opacity}"${group}/>`:"";
        const spans=layout.lines.map((line,lineIndex)=>{
          const runs=line.map((run,runIndex)=>{
            let runFill=escapeXml(run.color||item.color||"#16845b");
            if(run.gradient?.enabled){
              const id=`text-gradient-${index}-${lineIndex}-${runIndex}`;
              const angle=(Number(run.gradient.angle)||0)*Math.PI/180,dx=Math.cos(angle)*50,dy=Math.sin(angle)*50;
              gradients.push(`<linearGradient id="${id}" x1="${50-dx}%" y1="${50-dy}%" x2="${50+dx}%" y2="${50+dy}%"><stop offset="0%" stop-color="${escapeXml(run.color||item.color||"#16845b")}"/><stop offset="100%" stop-color="${escapeXml(run.gradient.color||"#ffffff")}"/></linearGradient>`);
              runFill=`url(#${id})`;
            }
            return `<tspan font-weight="${run.bold===undefined?textFontWeight(item):(run.bold?700:400)}" font-style="${run.italic===undefined?textFontStyle(item):(run.italic?"italic":"normal")}" fill="${runFill}">${escapeXml(run.text)}</tspan>`;
          }).join("");
          return `<tspan x="${item.x}" dy="${lineIndex===0?0:layout.lineHeight}">${runs}</tspan>`;
        }).join("");
        return bg+`<text x="${item.x}" y="${item.y+layout.ascent}" font-size="${item.size}" font-family="${escapeXml(item.fontFamily||"system-ui, sans-serif")}" ${stroke} xml:space="preserve" ${common}>${spans}</text>`;
      }
      if(item.type==="rect") return `<rect x="${item.x}" y="${item.y}" width="${item.width}" height="${item.height}" fill="${fill}"${stroke} ${common}/>`;
      if(item.type==="ellipse") return `<ellipse cx="${item.x+item.width/2}" cy="${item.y+item.height/2}" rx="${item.width/2}" ry="${item.height/2}" fill="${fill}"${stroke} ${common}/>`;
      if(item.type==="path"&&item.path){const b=item.pathBounds||{x:0,y:0,width:item.width,height:item.height};return `<g transform="translate(${item.x} ${item.y}) scale(${item.width/Math.max(1,b.width)} ${item.height/Math.max(1,b.height)}) translate(${-b.x} ${-b.y})" opacity="${opacity}"${group}><path d="${escapeXml(item.path)}" fill="${item.color?fill:"none"}" fill-rule="${escapeXml(item.fillRule||"nonzero")}" ${item.stroke?`stroke="${escapeXml(item.stroke)}" stroke-width="${item.strokeWidth||1}" vector-effect="non-scaling-stroke"`:""}/></g>`;}
      if(item.type==="image"&&item.src) return `<image x="${item.x}" y="${item.y}" width="${item.width}" height="${item.height}" href="${escapeXml(item.src)}" opacity="${opacity}"${group}${transform}/>`;
      return "";
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${gradients.join("")}</defs><rect width="100%" height="100%" fill="${escapeXml(backgroundColor)}"/>${content}</svg>`;
  };
  const exportMenu=$id("editor-export-options");
  const exportMenuComponent=$(".editor-export-menu",root);
  const closeExportMenu=()=>exportMenuComponent.close();

  $id("editor-export-svg").addEventListener("click",()=>{
    const url=URL.createObjectURL(new Blob([exportSvg()],{type:"image/svg+xml;charset=utf-8"}));
    const link=doc.createElement("a");link.download="image.svg";link.href=url;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    closeExportMenu();setStatus("SVGを書き出しました");
  },{signal});

  const exportPng=()=>{
    const old=selectedId;
    selectedId=null; draw();
    const data=canvas.toDataURL("image/png");
    selectedId=old; draw();
    return data;
  };
  $id("editor-export-png").addEventListener("click",()=>{
    const link=doc.createElement("a");
    link.download="image.png"; link.href=exportPng(); link.click();
    closeExportMenu();setStatus("PNGを書き出しました");
  },{signal});
  $id("editor-apply").addEventListener("click", async () => {
    if (!handoff) return;

    const result = {
      target: handoff.target || "image-editor",
      dataUrl: exportPng(),
      svg: handoff.target?.path?.toLowerCase().endsWith(".svg") ? exportSvg() : null,
      document: handoff.target?.type === "web-playground" ? null : snapshot(),
      playgroundState: handoff.playgroundState || null,
      createdAt: Date.now()
    };

    if (mode === "virtual") {
      if (typeof context.complete !== "function") return;
      const button = $id("editor-apply");
      button.disabled = true;
      try {
        await context.complete(result);
        cleanSnapshot = JSON.stringify(snapshot());
        setStatus("編集結果を元のツールに返しました");
      } catch (error) {
        button.disabled = false;
        setStatus("編集結果を返せませんでした: " + error.message);
      }
      return;
    }

    if (!handoff.returnTo || !storage) return;
    storage.set("imageEditor:result", result);
    storage.delete("imageEditor:handoff");
    const returnTo = handoff.returnTo;
    handoff = null;
    cleanSnapshot = JSON.stringify(snapshot());
    setStatus("編集結果を元のツールに返しています");
    window.spaRouter?.navigate(returnTo);
  }, { signal });
  $id("editor-reset").addEventListener("click",()=>{
    items.length=0; selectedId=null; selectedIds.clear(); saveHistory(); renderAll(); setStatus("キャンバスをリセットしました");
  },{signal});

  const loadDocument=async documentData=>{
    if(!documentData?.layers) return false;
    items.length=0;
    W = Math.max(1, Math.min(10000, Number(documentData.width) || W));
    H = Math.max(1, Math.min(10000, Number(documentData.height) || H));
    canvas.width = W;
    canvas.height = H;
    updateCanvasSizeUI();
    backgroundColor=documentData.background || "#ffffff";
    $id("background-color").value=backgroundColor;
    for(const layer of documentData.layers){
      const item={...layer};
      if(item.src) item.image=await getImage(item.src);
      items.push(item);
    }
    selectedId=null;
    selectedIds.clear();
    nextId = Math.max(0,...items.flatMap(item => [Number(String(item.id).split("-").pop()) || 0, Number(String(item.groupId || "").split("-").pop()) || 0])) + 1;
    saveHistory();
    renderAll();
    return true;
  };

  await (async()=>{
    if(handoff){
      $id("canvas-size-controls").hidden = true;
      $id("editor-apply").hidden = !(mode === "virtual" ? typeof context.complete === "function" : !!handoff.returnTo);
      if (handoff.target?.type === "web-playground") {
        $id("editor-apply").innerHTML = '<i data-lucide="check"></i> Playgroundに保存';
      }
      if(handoff.document) await loadDocument(handoff.document);
      else if (handoff.svgSource) {
        try {
          await importSvgFile(new File([handoff.svgSource], handoff.fileName || "image.svg", { type: "image/svg+xml" }));
        } catch { setStatus("連携元のSVGを読み込めませんでした"); }
      } else if(handoff.source){
        try {
          const image=await getImage(handoff.source);
          const scale=Math.min(1100/image.width,650/image.height,1);
          addItem({type:"image",name:handoff.fileName || "元画像",src:handoff.source,image,x:(W-image.width*scale)/2,y:(H-image.height*scale)/2,width:image.width*scale,height:image.height*scale});
        } catch { setStatus("連携元の画像を読み込めませんでした"); }
      }
    } else {
      $id("canvas-size-controls").hidden = false;
      $id("editor-apply").hidden=true;
      setStatus("画像やテキストを追加して編集を始めましょう");
    }
    updateCanvasSizeUI();
    if(!history.length) saveHistory();
    cleanSnapshot = JSON.stringify(snapshot());
    renderAll();
  })();

  const isDirty = () => cleanSnapshot !== null && JSON.stringify(snapshot()) !== cleanSnapshot;
  const beforeNavigate = () => {
    if (!isDirty()) return true;
    const overlay = $id("unsaved-changes-overlay");
    return new Promise(resolve => {
      const handleClose = event => {
        overlay.removeEventListener("close", handleClose);
        resolve(event.detail?.reason === "confirm");
      };
      overlay.addEventListener("close", handleClose);
      overlay.open();
    });
  };
  $id("leave-editor").addEventListener("click", () => $id("unsaved-changes-overlay").close("confirm"));
  $id("stay-editor").addEventListener("click", () => $id("unsaved-changes-overlay").close());
  if (mode === "normal") {
    unregisterBeforeLeave = window.spaRouter?.beforeLeave({
      beforeNavigate,
      beforeUnload: isDirty,
    }) || null;
  }

  return () => {
    zoomObserver.disconnect();
    closeContextMenu();
    contextMenu.remove();
    unregisterBeforeLeave?.();
    unregisterBeforeLeave = null;
  };
};

export { mount };