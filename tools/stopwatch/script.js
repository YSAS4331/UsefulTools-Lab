const $=s=>document.querySelector(s);
let cleanup;

export function init(){
  cleanup?.();

  const root=$("#tool.stopwatch");
  if(!root)return;

  const time=$("#sw-time");
  const start=$("#sw-start");
  const lap=$("#sw-lap");
  const laps=$("#sw-laps");
  const reset=$("#sw-reset");
  const ctl=new AbortController();
  const signal=ctl.signal;

  let running=false;
  let elapsed=0;
  let startedAt=0;
  let frame=0;

  const format=milliseconds=>{
    const totalSeconds=Math.floor(milliseconds/1000);
    const hours=Math.floor(totalSeconds/3600);
    const minutes=Math.floor(totalSeconds%3600/60);
    const seconds=totalSeconds%60;
    const ms=Math.floor(milliseconds%1000);

    return [hours,minutes,seconds]
      .map(value=>String(value).padStart(2,"0"))
      .join(":")+"."+String(ms).padStart(3,"0");
  };

  const currentTime=()=>elapsed+(running?performance.now()-startedAt:0);

  const tick=()=>{
    if(!running)return;
    time.textContent=format(currentTime());
    frame=requestAnimationFrame(tick);
  };

  start.addEventListener("click",()=>{
    if(running){
      elapsed=currentTime();
      running=false;
      cancelAnimationFrame(frame);
      start.textContent="再開";
      lap.disabled=true;
      time.textContent=format(elapsed);
      return;
    }

    startedAt=performance.now();
    running=true;
    start.textContent="一時停止";
    lap.disabled=false;
    tick();
  },{signal});

  lap.addEventListener("click",()=>{
    if(!running)return;
    const item=document.createElement("li");
    item.textContent=format(currentTime());
    laps.prepend(item);
  },{signal});

  reset.addEventListener("click",()=>{
    running=false;
    cancelAnimationFrame(frame);
    elapsed=0;
    time.textContent="00:00:00.000";
    start.textContent="スタート";
    lap.disabled=true;
    laps.replaceChildren();
  },{signal});

  time.textContent="00:00:00.000";
  cleanup=()=>{
    running=false;
    cancelAnimationFrame(frame);
    ctl.abort();
  };
}

export function unmount(){
  cleanup?.();
  cleanup=null;
}
