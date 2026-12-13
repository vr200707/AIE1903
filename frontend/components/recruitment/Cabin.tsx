"use client";
import {useEffect,useRef} from "react";
import {CableCar} from "lucide-react";

// Render only while interacting. Keep the vector car on devices without WebGL.
export default function Cabin(){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current!;
    const host=canvas.closest<HTMLElement>(".route-scene")!;
    let disposed=false,release=()=>{};
    async function init(){
      const [T,{RoundedBoxGeometry}]=await Promise.all([import("three"),import("three/examples/jsm/geometries/RoundedBoxGeometry.js")]);
      if(disposed)return;
      const context=canvas.getContext("webgl2",{alpha:true,antialias:true});
      if(!context)return;
      const renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true});
      renderer.setSize(240,240,false);
      const scene=new T.Scene(),car=new T.Group(),camera=new T.OrthographicCamera(-2,2,2,-2,.1,60);
      camera.position.set(0,.8,10);camera.lookAt(0,0,0);
      scene.add(car,new T.HemisphereLight(0xfff9eb,0xb2d5fa,1.9));
      const key=new T.DirectionalLight(0xffefdd,2.45);
      key.position.set(-4,7,4);scene.add(key);
      const navy=0x19334c,red=0xeb401d,white=0xf6faff;
      const parts:TMesh[]=[];
      type TMesh=import("three").Mesh<import("three").BufferGeometry,import("three").MeshStandardMaterial>;
      function box(x:number,y:number,z:number,w:number,h:number,d:number,color:number,r=.06){
        const part=new T.Mesh(new RoundedBoxGeometry(w,h,d,3,r),new T.MeshStandardMaterial({color,roughness:.36,metalness:.12}));
        part.position.set(x,y,z);car.add(part);parts.push(part);return part;
      }
      box(0,-.58,0,2.68,2.13,1.94,red,.44);
      box(0,-.27,0,2.73,1.18,1.99,navy,.26);
      box(0,.4,0,2.73,.24,1.99,white,.1);
      box(0,.59,0,2.3,.22,1.6,red);
      box(0,-1.58,0,2.21,.2,1.56,navy);
      box(0,1.13,0,.18,1,.22,navy).rotation.z=-.27;
      box(.11,1.65,0,1.54,.22,.38,navy);
      for(const sign of [-1,1]){
        box(sign*.59,-.26,1,1.05,.86,.05,0x507fa5,.02);
        box(sign*.59,-.1,1.04,.82,.07,.03,0xb5eaff).rotation.z=.12;
        box(sign*1.365,-.26,0,.05,.86,1.44,0x456988);
        box(sign*.86,-1.19,.97,.31,.12,.09,white);
        box(sign*.5,1.65,.21,.22,.23,.2,0x8faac4);
      }
      box(0,-1.15,1,.19,.19,.06,white).rotation.z=Math.PI/4;
      let frame=0;
      function draw(yaw:number){
        car.rotation.y=yaw;renderer.render(scene,camera);canvas.style.opacity="1";
        canvas.parentElement?.setAttribute("data-rendered","true")
      }
      draw(-.46);
      const move=(e:PointerEvent)=>{
        const r=host.getBoundingClientRect();
        cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>draw((e.clientX-r.left)/r.width*1.6-.98))
      };
      if(!matchMedia("(prefers-reduced-motion: reduce)").matches)host.addEventListener("pointermove",move);
      release=()=>{
        host.removeEventListener("pointermove",move);cancelAnimationFrame(frame);
        for(const part of parts){part.geometry.dispose();part.material.dispose()}
        renderer.dispose()
      };
    }
    void init().catch(()=>{});
    return ()=>{disposed=true;release()}
  },[]);
  return <><CableCar size={40}/><canvas ref={ref}/></>
}
