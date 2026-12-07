"use client";

import {useEffect,useRef,type RefObject} from "react";
import * as THREE from "three";
import {addReferencePortrait} from "./ReferencePortrait";
import {frameAvatar,type CameraPose,type PointerPose} from "./camera";

export const avatarLooks = [
  {id:"papercraft", label:"Papercraft", hair:0x674730, clothing:0xb79a74, skin:0xeac29a, swatch:"#bf9664"},
  {id:"studio", label:"Studio", hair:0x4e3029, clothing:0x344b64, skin:0xf1cdbb, swatch:"#344b64"},
  {id:"sunday", label:"Sunday", hair:0x8e593f, clothing:0x779c88, skin:0xf7d5c3, swatch:"#779c88"},
  {id:"editorial", label:"Editorial", hair:0x38323c, clothing:0x987696, skin:0xefc7b8, swatch:"#987696"},
] as const;

export default function Avatar({variant,look,pose,pointer,onUnavailable}:{
  variant:"woman"|"man";look:(typeof avatarLooks)[number]["id"];pose:CameraPose;pointer:RefObject<PointerPose>;onUnavailable:()=>void;
}) {
  const mount=useRef<HTMLDivElement>(null);
  const cameraPose=useRef(pose);
  useEffect(()=>{cameraPose.current=pose;},[pose]);

  useEffect(()=>{
    const host=mount.current!;
    let renderer:THREE.WebGLRenderer;
    try{renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});}
    catch{onUnavailable();return;}
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure=1;
    host.appendChild(renderer.domElement);
    const scene=new THREE.Scene();
    const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,60);
    let aspect=1;
    const avatar=new THREE.Group();
    scene.add(avatar,new THREE.HemisphereLight(0xfff9f0,0x71657b,2.7));
    const key=new THREE.DirectionalLight(0xfff4ed,2.35);
    key.position.set(-4,7,6);scene.add(key);
    const rim=new THREE.DirectionalLight(0xb5d4ff,1.6);
    rim.position.set(4,3,-5);scene.add(rim);

    const paperLook=look==="papercraft";
    function mesh(geometry:THREE.BufferGeometry,color:number,x:number,y:number,z:number) {
      const material=new THREE.MeshPhysicalMaterial({color,roughness:paperLook?.96:.68,clearcoat:paperLook?0:.08,flatShading:paperLook});
      const object=new THREE.Mesh(geometry,material);
      object.position.set(x,y,z);avatar.add(object);return object;
    }
    function ball(color:number,x:number,y:number,z:number,sx:number,sy:number,sz:number) {
      const object=mesh(new THREE.SphereGeometry(1,paperLook?24:48,paperLook?16:32),color,x,y,z);
      object.scale.set(sx,sy,sz);return object;
    }
    const head=new THREE.Group();
    avatar.add(head);
    const woman=variant==="woman";

    const style=avatarLooks.find(option=>option.id===look)!;
    const {skin}=style;
    const hair=paperLook&&woman?0x252324:style.hair;
    const shirt=paperLook&&woman?0xbf8135:style.clothing;
    const studio=look==="studio" || (paperLook && !woman), sunday=look==="sunday";
    const centerY=.65,faceWidth=woman?.76:.81,faceHeight=.96,faceDepth=.665,faceOrigin=.025;
    function attach(object:THREE.Object3D){head.add(object);}
    function stroke(color:number, points:THREE.Vector3[],radius:number){
      return mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),24,radius,8),color,0,0,0);
    }

    const jawWidth=(height:number)=>paperLook?1-Math.max(0,-height)*(woman?.31:.22):1;
    if(paperLook){
      addReferencePortrait(avatar,head,variant);
    }else{
      // Give the jacket a continuous chest, shoulder and waist silhouette.
      const shoulderWidth=woman?1.01:1.13;
      const sections=new THREE.CatmullRomCurve3([
        new THREE.Vector3(.86,.43,-2.13), new THREE.Vector3(.84,.42,-1.86),
        new THREE.Vector3(.91,.47,-1.51), new THREE.Vector3(.99,.48,-1.16),
        new THREE.Vector3(1,.43,-.91), new THREE.Vector3(.89,.36,-.74),
        new THREE.Vector3(.63,.315,-.62), new THREE.Vector3(.34,.27,-.54),
      ]);
      const torso=new THREE.LatheGeometry(sections.getPoints(40).map(p=>new THREE.Vector2(p.x, p.z)),64);
      const surface=torso.attributes.position;
      const rings=sections.getPoints(40);
      for(let i=0;i<surface.count;i++){
        const ring=rings[i % rings.length];
        surface.setXYZ(i,surface.getX(i)*shoulderWidth,surface.getY(i),surface.getZ(i)*ring.y/ring.x);
      }
      torso.computeVertexNormals();
      mesh(torso,shirt,0,0,0);
      for(const side of [-1,1]){
        const sleeve=ball(shirt,side*shoulderWidth*.92,-1.37,-.015,.275,.68,.37);
        sleeve.rotation.z=side*.22;
      }
      mesh(new THREE.CylinderGeometry(.235,.27,.38,40),skin,0,-.42,.01);
      function panel(points:number[][],color:number) {
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute("position",new THREE.Float32BufferAttribute(points.flat(),3));
        geometry.setIndex(points.length===3?[0,1,2]:[0,1,2,0,2,3]);
        geometry.computeVertexNormals();
        const part=mesh(geometry,color,0,0,0);
        part.material.side=THREE.DoubleSide;
        return part;
      }
      if(paperLook && woman){
        panel([[-.525,-2.13,.49],[.525,-2.13,.49],[.49,-1.39,.515],[-.49,-1.39,.515]],0xf2e5d0);
        for(const side of [-1,1]){
          panel([[side*.67,-.8,.34],[side*.84,-.86,.32],[side*.56,-1.51,.55],[side*.39,-1.51,.55]],0xf2e5d0);
          const buckle=mesh(new THREE.BoxGeometry(.16,.08,.03),0x9c7448,side*.49,-1.45,.56);
          buckle.rotation.z=side*.22;
          panel([[side*.18,-.56,.27],[side*.38,-.62,.34],[side*.29,-.99,.45],[side*.06,-.78,.42]],0xd39b53);
        }
      }else if(studio){
        const insert=new THREE.Shape();
        insert.moveTo(-.285,-.58);insert.lineTo(.285,-.58);insert.lineTo(.135,-1.26);
        insert.lineTo(0,-1.62);insert.lineTo(-.135,-1.26);insert.closePath();
        mesh(new THREE.ShapeGeometry(insert),paperLook?0x232325:0xfff5e8,0,0,.453);
        for(const side of [-1,1]){
          if(paperLook){
            panel([[side*.23,-.54,.28],[side*.55,-.66,.34],[side*.45,-1.035,.54],[side*.12,-1.32,.49]],0xc7ab88);
          }else{
            const lapel=ball(0x56718b,side*.235,-.94,.465,.115,.37,.058);
            lapel.rotation.z=side*-.28;
          }
        }
        ball(0xb8cad7,.058,-1.75,.43,.048,.048,.021);
      }else if(sunday){
        const collar=mesh(new THREE.TorusGeometry(.284,.036,14,60),0xe2eadc,0,-.58,.03);
        collar.rotation.x=Math.PI/2;
        collar.scale.y=.91;
      }else{
        mesh(new THREE.CylinderGeometry(.267,.32,.19,48),0x785876,0,-.54,.01);
      }
      head.scale.setScalar(.89);
      head.position.y=-.05;
      const face=ball(skin,0,centerY,faceOrigin,faceWidth,faceHeight,faceDepth);
      const faceVertices=face.geometry.attributes.position;
      for(let i=0;i<faceVertices.count;i++){
        faceVertices.setX(i,faceVertices.getX(i)*jawWidth(faceVertices.getY(i)));
      }
      face.geometry.computeVertexNormals();
      attach(face);
        for(const side of [-1,1]){
          attach(ball(skin,side*faceWidth,.55,0,.14,.24,.16));
          attach(ball(0xd5a394,side*(faceWidth+.066),.55,.09,.053,.127,.063));
          attach(ball(0xfff0e6,side*.273,.77,.622,.135,.05,.041));
          attach(ball(0x665043,side*.273,.77,.654,.046,.048,.018));
          attach(ball(0x281f20,side*.273,.77,.671,.023,.031,.009));
          attach(ball(0xffffff,side*.273-.011,.782,.681,.011,.012,.006));
          attach(stroke(hair,[new THREE.Vector3(side*.145,.906,.652),new THREE.Vector3(side*.27,.925,.647),new THREE.Vector3(side*.418,.898,.587)],.015));
        }
        attach(ball(skin,0,.58,.644,.069,.19,.09));
        attach(ball(skin,0,.458,.705,.091,.064,.064));
        attach(stroke(0xa06865,[new THREE.Vector3(-.145,.263,.65),new THREE.Vector3(0,.229,.681),new THREE.Vector3(.145,.263,.65)],.011));
        attach(ball(0xc48d89,0,.238,.628,.10,.022,.02));
      // Sculpted hairline over the head, with a longer back silhouette on the woman model.
      const scalp=new THREE.PlaneGeometry(1,1,paperLook?32:96,paperLook?12:34);
      const scalpPoints=scalp.attributes.position;
      for(let i=0;i<scalpPoints.count;i++){
        const u=scalp.attributes.uv.getX(i),v=scalp.attributes.uv.getY(i);
        const az=(u-.5)*Math.PI*2,front=Math.max(0,Math.cos(az));
        const back=woman?(sunday?2.4:studio?2.16:1.96):(sunday?1.94:1.76);
        const part=studio?.12:sunday?.075:.18;
        const hairline=back-(back-.98)*front+part*Math.sin(az*2)*front;
        const polar=v*hairline;
        scalpPoints.setXYZ(i,(faceWidth+.065)*Math.sin(polar)*Math.sin(az),
          centerY+(faceHeight+.075)*Math.cos(polar),faceOrigin+(faceDepth+.062)*Math.sin(polar)*Math.cos(az));
      }
      scalp.setIndex(Array.from(scalp.index!.array).reverse());
      scalp.computeVertexNormals();
      const cap=mesh(scalp,hair,0,0,0);
      cap.material.side=THREE.DoubleSide;
      attach(cap);
      if(paperLook){
        const locks=woman?7:10;
        for(let i=0;i<locks;i++){
          const x=(i/(locks-1)-.5)*1.39;
          const edge=Math.abs(x)/.695;
          const z=.55-edge*.17;
          const top=(woman?1.41:1.57)-edge*.18;
          // Each lock folds along a raised centre edge, like a piece of paper.
          const tip=x+(woman?.13:-.13);
          const y=1.1-edge*.16+(i%3)*.075;
          attach(panel([[x-.146,top,z],[tip,y,z+.075],[x,top-.095,z+.18]],i%3===0?(woman?0x373234:0x8a6344):hair));
          attach(panel([[x,top-.095,z+.18],[tip,y,z+.075],[x+.14,top+.045,z-.02]],woman?0x2b2829:0x755136));
        }
        if(woman){
          for(const side of [-1,1]){
            const bob=ball(hair,side*.63,.60,-.19,.24,.64,.42);
            bob.rotation.z=side*.09;attach(bob);
            const earring=mesh(new THREE.OctahedronGeometry(.095),0xd2a04d,side*.757,.335,.23);
            earring.scale.y=1.36;attach(earring);
          }
          const hat=new THREE.Group();
          hat.rotation.z=-.085;hat.position.set(.015,1.34,-.11);
          hat.add(mesh(new THREE.CylinderGeometry(.82,1.14,.14,12,1,true),0xd3b99a,0,0,0));
          hat.add(mesh(new THREE.CylinderGeometry(.655,.81,.48,12),0xf1e5cf,0,.26,0));
          hat.add(mesh(new THREE.CylinderGeometry(.795,.825,.085,12,1,true),0xb69273,0,.075,0));
          head.add(hat);
        }else{
          const crown=ball(hair,-.035,1.43,-.025,.74,.35,.64);
          crown.rotation.z=.15;attach(crown);
        }
      }else if(woman && !sunday && !studio){
        attach(ball(hair,.08,1.2,-.54,.44,.44,.43));
      }else if(woman){
        for(const side of [-1,1]){
          const length=sunday?.96:.53;
          const lock=ball(hair,side*.62,sunday?.23:.58,-.23,.25,length,.33);
          lock.rotation.z=side*(sunday?.18:.11);
          attach(lock);
        }
      }else{
        const sweep=ball(hair,studio?-.18:.03,1.46,.14,sunday?.58:.55,sunday?.22:.165,.5);
        sweep.rotation.z=studio?.28:-.18;
        attach(sweep);
      }
      if(look==="editorial" || (paperLook && !woman)){
        for(const side of [-1,1]){
          const frame=paperLook?0x292729:0x8e6856;
          const glasses=mesh(new THREE.TorusGeometry(paperLook?.168:.128,.012,10,32),frame,side*.27,.76,.722);
          if(paperLook){
            const shape=glasses.geometry.attributes.position;
            for(let i=0;i<shape.count;i++){
              const x=shape.getX(i),y=shape.getY(i);
              const angle=Math.atan2(y,x);
              const square=Math.pow(Math.abs(Math.cos(angle))**3+Math.abs(Math.sin(angle))**3,-1/3);
              shape.setXY(i,x*square,y*square);
            }
            glasses.geometry.computeVertexNormals();
          }
          glasses.scale.y=.79;
          attach(glasses);
        }
        attach(stroke(paperLook?0x292729:0x8e6856,[new THREE.Vector3(-.152,.77,.708),new THREE.Vector3(0,.806,.738),new THREE.Vector3(.152,.77,.708)],.01));
      }

    }

    const observer=new ResizeObserver(()=>{
      aspect=host.clientWidth/Math.max(1,host.clientHeight);
      renderer.setSize(host.clientWidth,host.clientHeight);
    });
    observer.observe(host);
    let frame=0;
    const current=new THREE.Vector3(cameraPose.current.yaw,cameraPose.current.pitch,Number(cameraPose.current.detail));
    const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
    function draw(){
      frameAvatar(camera,aspect,current,cameraPose.current,reduce?1:.075,false,reduce?undefined:pointer.current);
      renderer.render(scene,camera);
      frame=requestAnimationFrame(draw);
    }
    frame=requestAnimationFrame(draw);
    return ()=>{
      cancelAnimationFrame(frame);observer.disconnect();
      scene.traverse(node=>{
        if(node instanceof THREE.Mesh){node.geometry.dispose();node.material.map?.dispose();node.material.dispose();}
      });
      renderer.dispose();renderer.domElement.remove();
    };
  },[variant,look,pointer,onUnavailable]);
  return <div ref={mount} className="absolute inset-0" aria-hidden="true"/>;
}
