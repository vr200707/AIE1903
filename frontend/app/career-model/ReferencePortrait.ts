import * as THREE from "three";

type Variant="woman"|"man";
type Ring=readonly [height:number,width:number,front:number,back:number,center:number];

const women:Ring[]=[
  [-.78,.32,.25,.27,-.045],[-.57,.255,.23,.263,-.045],[-.37,.237,.23,.25,-.045],
  [-.22,.26,.28,.31,-.04],[-.12,.31,.45,.36,-.03],[-.015,.38,.53,.43,-.02],
  [.135,.49,.54,.52,-.02],[.32,.61,.57,.59,-.03],[.52,.666,.60,.64,-.04],
  [.70,.672,.58,.66,-.06],[.86,.651,.575,.65,-.08],[1.02,.62,.52,.61,-.1],
  [1.19,.54,.46,.53,-.11],[1.33,.39,.34,.41,-.11],[1.42,.13,.14,.17,-.11],
];
const men:Ring[]=[
  [-.78,.34,.27,.28,-.04],[-.58,.28,.245,.27,-.035],[-.37,.265,.26,.29,-.04],
  [-.22,.29,.30,.36,-.04],[-.11,.34,.48,.4,-.025],[.005,.44,.55,.43,-.035],
  [.19,.56,.59,.54,-.045],[.37,.65,.60,.59,-.055],[.56,.693,.615,.655,-.06],
  [.73,.697,.60,.68,-.07],[.93,.678,.573,.661,-.085],[1.09,.63,.54,.625,-.095],
  [1.22,.52,.435,.50,-.105],[1.37,.36,.31,.38,-.11],[1.46,.14,.14,.16,-.11],
];

const shoulders:Ring[]=[
  [-2.14,.81,.42,.37,-.02],[-1.95,.83,.44,.39,-.035],[-1.66,.90,.48,.405,-.04],
  [-1.38,1.01,.489,.412,-.04],[-1.16,1.065,.445,.397,-.04],
  [-.97,.96,.374,.354,-.04],[-.84,.75,.33,.305,-.041],[-.75,.48,.29,.27,-.043],
  [-.73,.34,.262,.255,-.04],
];

// The pivot is buried inside the shirt collar. The neck is part of the same mesh as the skull.
const pivot=-.68;
const paperRoughness=.94;

function sample(rings:Ring[], y:number):Ring {
  const i=rings.findIndex(ring=>ring[0]>=y);
  if(i<0)return rings[rings.length-1];
  if(i===0)return rings[0];
  const a=rings[i-1],b=rings[i],t=(y-a[0])/(b[0]-a[0]);
  return [y,THREE.MathUtils.lerp(a[1],b[1],t),THREE.MathUtils.lerp(a[2],b[2],t),
    THREE.MathUtils.lerp(a[3],b[3],t),THREE.MathUtils.lerp(a[4],b[4],t)];
}

function frontZ(ring:Ring,x:number,variant?:Variant) {
  const [y,width,front,,center]=ring;
  const edge=Math.sqrt(Math.max(0,1-(x/width)**2));
  const bump=(cx:number,cy:number,rx:number,ry:number)=>{
    return Math.exp(-(((x-cx)/rx)**2+((y-cy)/ry)**2));
  };
  if(!variant)return center+front*edge;
  const nose=(variant==="woman"?.219:.212)*bump(.015,.391,.122,.103)
    +.119*bump(.012,.569,.09,.23)+.079*bump(.019,.34,.178,.068);
  const eyes=.066*(bump(.294,.675,.155,.095)+bump(-.294,.675,.155,.095));
  const cheeks=.043*(bump(.392,.46,.13,.137)+bump(-.392,.46,.13,.137));
  const lip=.071*bump(.01,.175,.214,.098);
  return center+(front+nose-eyes+cheeks+lip)*edge;
}

function ringsGeometry(rings:Ring[], yOffset:number, variant?:Variant) {
  const sides=40,positions:number[]=[],indices:number[]=[];
  for(let r=0;r<rings.length;r++){
    const ring=rings[r],[y,width,,back,center]=ring;
    for(let i=0;i<sides;i++){
      const radians=i*2*Math.PI/sides,x=Math.sin(radians)*width;
      const z=Math.cos(radians)>=0?frontZ(ring,x,variant):center+back*Math.cos(radians);
      positions.push(x,y-yOffset,z);
      const a=r*sides+i,b=r*sides+(i+1)%sides;
      if(r<rings.length-1)indices.push(a,b,a+sides,b,b+sides,a+sides);
    }
  }
  for(const top of [false,true]){
    const row=top?rings.length-1:0;
    const [y,,,,center]=rings[row],cap=positions.length/3;
    positions.push(0,y-yOffset,center);
    for(let i=0;i<sides;i++){
      const a=row*sides+i,b=row*sides+(i+1)%sides;
      indices.push(cap,top?a:b,top?b:a);
    }
  }
  return geometry(positions,indices);
}

function geometry(positions:number[],indices:number[]) {
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
  g.setIndex(indices);g.computeVertexNormals();
  return g;
}

function paper(geo:THREE.BufferGeometry,color:number,x=0,y=0,z=0) {
  const material=new THREE.MeshStandardMaterial({color,roughness:paperRoughness,flatShading:true,side:THREE.DoubleSide});
  const object=new THREE.Mesh(geo,material);
  object.position.set(x,y,z);
  return object;
}

function ellipsoid(color:number,x:number,y:number,z:number,sx:number,sy:number,sz:number) {
  const m=paper(new THREE.SphereGeometry(1,14,10),color,x,y,z);
  m.scale.set(sx,sy,sz);
  return m;
}

function patch(vertices:number[][],color:number) {
  return paper(geometry(vertices.flat(),vertices.length===3?[0,1,2]:[0,1,2,0,2,3]),color);
}

function line(points:number[][],radius:number,color:number) {
  return paper(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(a=>new THREE.Vector3(...a))),16,radius,7),color);
}

function hairCap(variant:Variant) {
  const woman=variant==="woman",segments=36,rings=13,coordinates=[],indices=[];
  for(let r=0;r<=rings;r++){
    for(let i=0;i<segments;i++){
      const a=i*2*Math.PI/segments,front=Math.max(0,Math.cos(a));
      const end=(woman?2.48:1.92)-(woman?1.37:1.0)*front+.14*Math.sin(a*2)*front;
      const t=Math.max(.013,r/rings)*end;
      const ripple=1+.028*Math.sin(i*2.7+r*.5);
      coordinates.push((woman?.745:.763)*Math.sin(t)*Math.sin(a)*ripple,
        .67+.932*Math.cos(t),-.096+(woman?.733:.742)*Math.sin(t)*Math.cos(a)*ripple);
      if(r<rings){
        const v=r*segments+i,w=r*segments+(i+1)%segments;
        indices.push(v,v+segments,w,w,v+segments,w+segments);
      }
    }
  }
  return geometry(coordinates,indices);
}

function brimGeometry() {
  // Two shallow surfaces and a thin edge, independent of the hat crown.
  const sides=32,vertices:number[]=[],indices:number[]=[];
  for(const yOffset of [0,-.025]){
    for(const outer of [false,true]){
      for(let i=0;i<sides;i++){
        const a=i*2*Math.PI/sides;
        const x=Math.sin(a)*(outer?1.039:.66);
        const z=Math.cos(a)*(outer?.95:.623);
        const y=outer?-.045-.13*Math.max(0,Math.cos(a))+.047*Math.sin(a):.13;
        vertices.push(x,y+yOffset,z);
      }
    }
  }
  for(let i=0;i<sides;i++){
    const j=(i+1)%sides,n=sides;
    indices.push(i,n+i,j,j,n+i,n+j,2*n+i,2*n+j,3*n+i,2*n+j,3*n+j,3*n+i,
      n+i,3*n+i,n+j,n+j,3*n+i,3*n+j,i,j,2*n+i,j,2*n+j,2*n+i);
  }
  return geometry(vertices,indices);
}

export function addReferencePortrait(avatar:THREE.Group, head:THREE.Group, variant:Variant) {
  const woman=variant==="woman",rings=woman?women:men;
  const skin=woman?0xeab38c:0xd7a575;
  const hair=woman?0x211f22:0x5a3c29;
  const garment=woman?0xc08537:0xb09775;
  const chest=paper(ringsGeometry(shoulders,0),garment);
  avatar.add(chest);
  for(const side of [-1,1]){
    const sleeve=ellipsoid(garment,side*.963,-1.467,-.107,.28,.635,.361);
    sleeve.rotation.z=side*.16;
    avatar.add(sleeve);
    if(woman){
      avatar.add(patch([[side*.52,-.85,.265],[side*.69,-.91,.273],[side*.56,-1.57,.464],[side*.397,-1.57,.464]],0xece0ca));
      avatar.add(paper(new THREE.BoxGeometry(.163,.09,.036),0xae8c60,side*.486,-1.53,.476));
      avatar.add(patch([[side*.17,-.78,.24],[side*.421,-.86,.318],[side*.34,-1.167,.44],[side*.06,-.99,.43]],0xdda75c));
    }else{
      avatar.add(patch([[side*.275,-.756,.216],[side*.56,-.847,.30],[side*.414,-1.167,.437],[side*.11,-1.43,.482]],0xc6aa82));
    }
  }
  avatar.add(woman
    ?patch([[-.56,-2.14,.405],[.56,-2.14,.405],[.525,-1.53,.476],[-.525,-1.53,.476]],0xeee1ca)
    :patch([[-.263,-.779,.256],[.263,-.779,.256],[.224,-1.526,.499],[-.224,-1.526,.499]],0x242429));

  head.position.y=pivot;
  const details=new THREE.Group();
  details.position.y=-pivot;
  const facialRings=rings.flatMap((ring,i)=>i===0?[ring]:[sample(rings,(rings[i-1][0]+ring[0])/2),ring]);
  head.add(paper(ringsGeometry(facialRings,pivot,variant),skin),details);
  details.add(paper(hairCap(variant),hair));

  const skinPoint=(x:number,y:number,offset=.021)=>[x,y,frontZ(sample(rings,y),x,variant)+offset];
  for(const side of [-1,1]){
    const ear=ellipsoid(skin,side*(woman?.636:.67),.477,-.078,.136,.214,.137);
    ear.rotation.z=-side*.13;
    details.add(ear,ellipsoid(0xac6c54,side*(woman?.699:.734),.491,.014,.048,.112,.041));
    const eyeY=.672;
    const eye=ellipsoid(0xf3e6d6,side*.293,eyeY,frontZ(sample(rings,eyeY),side*.293,variant)+.002,woman?.143:.125,.056,.068);
    eye.rotation.y=side*.30;eye.rotation.z=side*.105;
    const iris=skinPoint(side*.283,eyeY+.008,.062);
    details.add(eye,ellipsoid(0x4a3023,iris[0],iris[1],iris[2],.058,.053,.021),
      ellipsoid(0x221a19,iris[0],iris[1],iris[2]+.017,.032,.035,.012),
      ellipsoid(0xfcf3df,iris[0]-.018,iris[1]+.021,iris[2]+.024,.011,.011,.008));
    details.add(line([skinPoint(side*.144,eyeY-.005,.03),skinPoint(side*.233,eyeY+.052,.063),
      skinPoint(side*.349,eyeY+.051,.046),skinPoint(side*.439,eyeY+.026,.012)],woman?.017:.012,0x36221d));
    details.add(line([skinPoint(side*.15,.814),skinPoint(side*.256,.864),skinPoint(side*.36,.85),
      skinPoint(side*.443,.814)],woman?.021:.028,hair));
    details.add(patch([skinPoint(side*.044,.317,.012),skinPoint(side*.101,.342,.015),
      skinPoint(side*.119,.305,.01)],0xa96d55));
    if(woman){
      const bob=ellipsoid(hair,side*.646,.437,-.319,.225,.55,.433);
      bob.rotation.z=-side*.14;
      details.add(bob,paper(new THREE.OctahedronGeometry(.093),0xc9974e,side*.726,.212,.081));
    }else{
      const points=[];
      for(let i=0;i<=32;i++){
        const a=(i%32)*Math.PI/16,c=Math.cos(a),s=Math.sin(a);
        const x=side*.294+.171*Math.sign(c)*Math.abs(c)**.8;
        const y=.659+.144*Math.sign(s)*Math.abs(s)**.8;
        points.push(skinPoint(x,y,.087));
      }
      details.add(line(points,.015,0x302621));
    }
  }
  if(!woman)details.add(line([skinPoint(-.126,.719,.08),skinPoint(0,.74,.055),skinPoint(.126,.719,.08)],.012,0x302621));

  details.add(line([skinPoint(-.149,.166,.008),skinPoint(-.042,.177,.018),
    skinPoint(.016,.164,.023),skinPoint(.090,.177,.012),skinPoint(.154,.185,.006)],.012,0x884635));
  details.add(patch([skinPoint(-.126,.164,.014),skinPoint(.138,.182,.01),
    skinPoint(.066,.133,.009),skinPoint(-.041,.128,.015)],woman?0xc78673:0xb27860));

  for(let i=0;i<(woman?7:9);i++){
    const count=woman?7:9;
    const x=(i/(count-1)-.5)*1.24;
    const edge=Math.abs(x)/.62;
    const root=1.455-edge*.16;
    const z=.323-edge*.106;
    const tipX=x+(woman?.119:-.14);
    const tipY=(woman?1.037:1.139)-edge*.16+(i%3)*.071;
    const tipZ=frontZ(sample(rings,tipY),tipX,variant)+.097;
    const hi=woman?0x342d30:0x7b5438;
    const lo=woman?0x262329:0x61412d;
    details.add(patch([[x-.15,root,z],[tipX,tipY,tipZ],[x,root-.10,z+.217]],i%2?hair:hi),
      patch([[x,root-.1,z+.217],[tipX,tipY,tipZ],[x+.17,root+.051,z-.045]],lo));
  }

  if(woman){
    const hat=new THREE.Group();
    hat.position.set(.026,1.39,-.108);
    hat.rotation.z=-.105;
    hat.rotation.x=.088;
    const crown=new THREE.CylinderGeometry(.52,.67,.414,20,2);
    crown.scale(1,1,.936);
    hat.add(paper(brimGeometry(),0xdac3a0),paper(crown,0xf6e5c8,0,.326,0));
    const ribbon=new THREE.CylinderGeometry(.649,.678,.06,20,1,true);
    ribbon.scale(1,1,.937);
    hat.add(paper(ribbon,0xb5916b,0,.152,0));
    details.add(hat);
  }
}
