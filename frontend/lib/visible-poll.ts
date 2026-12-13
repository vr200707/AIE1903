// Keep the current view fresh without polling while another tab is active.
export function pollVisible(callback:()=>void, delay:number){
  let timer:number|undefined;
  function sync(){
    window.clearInterval(timer);
    if(document.hidden)return;
    callback();
    timer=window.setInterval(callback,delay);
  }
  document.addEventListener("visibilitychange",sync);
  sync();
  return ()=>{
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange",sync);
  };
}
