import * as THREE from "three";

export type PointerPose={yaw:number;pitch:number};

export type CameraPose={yaw:number; pitch:number; detail:boolean};

export const overviewPose:CameraPose={yaw:0,pitch:.035,detail:false};

export function résuméPose(key:string,index:number):CameraPose {
  // Each milestone keeps a distinct angle even when revisited or reloaded.
  const seed=Array.from(key).reduce((sum,char)=>(sum*31+char.charCodeAt(0))>>>0,0);
  const fraction=((seed+index*17)%23)/23;
  const turn=index*2.399963+(seed%13)*.09;
  return {yaw:Math.sin(turn)*.64,pitch:(index%2?-1:1)*(.13+fraction*.12),detail:true};
}

export function frameAvatar(camera:THREE.OrthographicCamera,aspect:number,position:THREE.Vector3,pose:CameraPose,gain:number,imported=false,pointer:PointerPose={yaw:0,pitch:0}){
  position.x=THREE.MathUtils.lerp(position.x,pose.yaw+pointer.yaw,gain);
  position.y=THREE.MathUtils.lerp(position.y,pose.pitch+pointer.pitch,gain);
  position.z=THREE.MathUtils.lerp(position.z,Number(pose.detail),gain);
  const detail=position.z;
  const height=THREE.MathUtils.lerp(imported?4.6:4.9,imported?2.27:2.72,detail)*Math.max(1,.83/aspect);
  const width=height*aspect;
  const shift=aspect>1.24?.225*detail:0;
  const center=THREE.MathUtils.lerp(imported?0:.15,imported?.85:.79,detail);
  const yaw=position.x,pitch=position.y,radius=9;
  camera.left=-width*(.5-shift);camera.right=width*(.5+shift);camera.top=height/2;camera.bottom=-height/2;
  camera.position.set(Math.sin(yaw)*Math.cos(pitch)*radius,center+Math.sin(pitch)*radius,Math.cos(yaw)*Math.cos(pitch)*radius);
  camera.lookAt(0,center,0);camera.updateProjectionMatrix();
}
