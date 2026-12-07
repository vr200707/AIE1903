"use client";

import {useEffect,useRef,type RefObject,useState} from "react";
import * as THREE from "three";
import {GLTFLoader} from "three/addons/loaders/GLTFLoader.js";

import {frameAvatar,type CameraPose,type PointerPose} from "./camera";

function disposeModel(root:THREE.Object3D) {
  const geometry=new Set<THREE.BufferGeometry>();
  const materials=new Set<THREE.Material>();
  const textures=new Set<THREE.Texture>();
  root.traverse(node=>{
    if(!(node instanceof THREE.Mesh || node instanceof THREE.Sprite))return;
    if(node instanceof THREE.Mesh)geometry.add(node.geometry);
    for(const material of (Array.isArray(node.material)?node.material:[node.material])){
      materials.add(material);
      for(const value of Object.values(material))if(value instanceof THREE.Texture)textures.add(value);
    }
  });
  geometry.forEach(item=>item.dispose());
  materials.forEach(item=>item.dispose());
  textures.forEach(item=>item.dispose());
}

export default function ImportedAvatar({url,pose,pointer}:{url:string;pose:CameraPose;pointer?:RefObject<PointerPose>}) {
  const host=useRef<HTMLDivElement>(null);
  const cameraPose=useRef(pose);
  const [status,setStatus]=useState<"loading"|"ready"|"failed">("loading");
  useEffect(()=>{cameraPose.current=pose;},[pose]);

  useEffect(()=>{
    const element=host.current!;
    let renderer:THREE.WebGLRenderer;
    try{renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});}
    catch{
      queueMicrotask(()=>setStatus("failed"));
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    element.appendChild(renderer.domElement);
    const scene=new THREE.Scene();
    const model=new THREE.Group();
    const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,40);
    scene.add(model,new THREE.HemisphereLight(0xfff8ec,0xa5b1cc,2.3));
    const key=new THREE.DirectionalLight(0xffffff,2);
    key.position.set(-3,6,6);scene.add(key);
    let source:THREE.Object3D|undefined,active=true;
    new GLTFLoader().load(url,gltf=>{
      source=gltf.scene;
      if(!active){disposeModel(source);return;}
      const original=gltf.scene.getObjectByName("model");
      // The editor exports its camera and focus landmarks alongside the character.
      if(!original){setStatus("failed");return;}
      model.add(original);
      const base=original.getObjectByName("Mesh_0") ?? original.getObjectByName("mesh_node") ?? original;
      model.updateMatrixWorld(true);
      const bounds=new THREE.Box3();
      if(base instanceof THREE.Mesh){
        base.geometry.computeBoundingBox();
        bounds.copy(base.geometry.boundingBox!).applyMatrix4(base.matrixWorld);
      }else bounds.setFromObject(base);
      const center=bounds.getCenter(new THREE.Vector3());
      const size=bounds.getSize(new THREE.Vector3());
      if(!Number.isFinite(size.y)||size.y===0){setStatus("failed");return;}
      const factor=3.75/size.y;
      model.scale.setScalar(factor);
      model.position.set(-center.x*factor,-center.y*factor,-center.z*factor);
      model.updateMatrixWorld(true);
      if(!pointer)draw();
      setStatus("ready");
    },undefined,()=>{if(active)setStatus("failed");});

    let aspect=1,frame=0;
    const current=new THREE.Vector3(cameraPose.current.yaw,cameraPose.current.pitch,Number(cameraPose.current.detail));
    const observer=new ResizeObserver(()=>{
      aspect=element.clientWidth/Math.max(1,element.clientHeight);
      renderer.setSize(element.clientWidth,element.clientHeight);
      if(!pointer)draw();
    });
    observer.observe(element);
    const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
    function draw(){
      frameAvatar(camera,aspect,current,cameraPose.current,reduce||!pointer?1:.075,true,reduce?undefined:pointer?.current);
      renderer.render(scene,camera);
      if(pointer)frame=requestAnimationFrame(draw);
    }
    if(pointer)frame=requestAnimationFrame(draw);
    return ()=>{
      active=false;cancelAnimationFrame(frame);observer.disconnect();
      disposeModel(scene);
      if(source)disposeModel(source);
      renderer.dispose();
      renderer.domElement.remove();
    };
  },[pointer,url]);

  return <div ref={host} className="absolute inset-0">
    {status!=="ready"&&<p role="status" className="pointer-events-none absolute inset-0 z-10 grid place-items-center px-2 text-center text-sm text-white">
      {pointer
        ? (status==="loading"?"Loading Intro3D model…":"Could not load the avatar. Reload the page to try again.")
        : (status==="loading"?"Loading avatar…":"Open 3D profile")}
    </p>}
  </div>;
}
