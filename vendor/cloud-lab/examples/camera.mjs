import {clouds,frame,direction,orbit} from '../engine/index.mjs';
import {rad} from '../engine/library.mjs';

export const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
import {experiences,panView} from './experiences.mjs';
const pi=Math.PI;
export function aim(camera,x,y,aspect){
  // Inverse of the view basis in trace.glsl. Coordinates run from 0 to 1.
  const {yaw,pitch,fov}=camera;
  const s=Math.tan(fov*rad/2);
  const u=(2*x-1)*aspect*s,v=(1-2*y)*s;
  const base=Math.cos(pitch)-v*Math.sin(pitch);
  const az=yaw+Math.atan2(u,base);
  const alt=Math.asin(clamp((Math.sin(pitch)+v*Math.cos(pitch))/Math.hypot(1,u,v),-1,1));
  return {bearing:Math.round(Math.atan2(Math.sin(az),Math.cos(az))/rad*10)/10,
    elevation:Math.round(clamp(alt/rad,-35,89)*10)/10};
}
export const duration=54;
export function flight(id,time,aspect){
  const {focus:[x,y,z],distance,pitch,fov}=clouds[id];
  const home=frame(id,aspect);
  const s=distance/9.27;
  const low=id==='mammatus',layer=id==='sea'||id==='stratocumulus';
  const lift=low?-.82:layer?.77:1;
  const under=low?-.87:layer?.4:0;
  const tilt=low?.3:layer?-.24:.08;
  // Camera keys specify position, unwrapped yaw, elevation and vertical FOV.
  // The route grazes the illuminated edge, enters a gap and orbits home.
  const keys=[
    [...home.position,0,pitch,fov],
    [x-.42*s,y-.42*s*lift,z-5.76*s,.14,pitch*.63,48],
    [x-.28*s,y+.51*s*lift,z-3.45*s,.38,tilt*.22,56],
    [x+.19*s,y+.03*s+under,z-1.26*s,.53,tilt,65],
    [x+.58*s,y+.31*s*lift,z+.34*s,-.48,tilt+.075,66],
    [x+2.05*s,y+.67*s*lift,z+1.67*s,-2.04,-.095*lift,61],
    [x+3.54*s,y+1.1*s*lift,z+4.7*s,-2.47,-.16*lift,54],
    [x+.81*s,y+1.8*s*lift,z+7.3*s,-3.01,-.29*lift,49],
    [x-4.8*s,y+2.84*s*lift,z+5.84*s,-3.83,-.39*lift,51],
    [x-7.94*s,y+2.55*s*lift,z+.07*s,-4.71,-.31*lift,47],
    [x-6.78*s,y+1.14*s*lift,z-4.85*s,-5.32,-.13*lift,45],
    [x-3.74*s,y-.3*s*lift,z-8*s,-5.84,pitch*.81,43]
  ];
  // Different formations have different clear corridors. Cross a tower at
  // its outer wall, look up under a shelf, skim the two horizontal decks.
  const routes={
    cumulonimbus:[
      [.8,5,-11,.12,.035],[1.72,5.38,-6,.19,.17],[2.34,5.1,-2.8,.48,.21],
      [2.66,5.6,.19,-.79,.18],[3.88,6.03,3.1,-2.13,.11]
    ],
    supercell:[
      [.2,1.06,-11.4,.06,.19],[1.5,.38,-7.36,.16,.24],[2.13,.58,-3.91,.37,.26],
      [2.82,1.1,-1.59,-.72,.22],[3.81,1.68,2.29,-2.16,.21]
    ],
    mammatus:[
      [-.55,-.75,-6.86,.2,.47],[-.12,.11,-4.61,.48,.38],[.4,.77,-2.94,.51,.32],
      [.68,.51,-1.16,-.29,.29],[1.85,.14,1.34,-1.92,.34],[2.59,-.12,3.5,-2.51,.38]
    ],
    lenticular:[
      [-.34,2.61,-7.6,.17,.04],[.32,2.08,-4.6,.24,.08],[.76,2.18,-1.95,.33,.045],
      [1.19,2.2,-.03,-.57,.015],[2.95,2.55,1.97,-2.08,.1]
    ],
    stratocumulus:[[.09,3.17,-5.35,.14,-.31],[.4,2.24,-3.76,.38,-.17]],
    sea:[[.19,3.22,-5.02,.17,-.17],[.29,2.69,-3.26,.21,-.11]]
  };
  routes[id]?.forEach((v,i)=>{keys[i+1]=[...v,keys[i+1][5]]});
  const k=((time%duration+duration)%duration)*keys.length/duration;
  const i=Math.floor(k),t=k-i;
  const at=(j,l)=>keys[(j+keys.length)%keys.length][l]-(l===3?2*pi*Math.floor(j/keys.length):0);
  const values=keys[i].map((b,l)=>{
    const a=at(i-1,l),c=at(i+1,l),d=at(i+2,l);
    return b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
  });
  return {position:values.slice(0,3),yaw:values[3],pitch:values[4],fov:values[5]};
}

export class Camera {
  constructor(id,aspect){this.reset(id,aspect)}
  reset(id=this.id,aspect=this.aspect){
    this.id=id;
    this.route=null;
    this.elapsed=0;
    this.aspect=aspect;
    this.view=frame(id,aspect);
    this.target=clouds[id].focus;
    this.mode='orbit';
    this.guided=false;
    this.pristine=true;
  }
  resize(aspect){
    this.aspect=aspect;
    if(this.pristine)this.view=frame(this.id,aspect);
  }
  get radius(){return Math.hypot(...this.target.map((v,i)=>v-this.view.position[i]))}
  seek(seconds){
    this.elapsed=seconds;
    if(!this.guided)return;
    const path=experiences[this.route];
    this.view=path?.pan?panView(this.route,seconds,this.aspect):flight(this.id,seconds+(path?.lead||0),this.aspect);
  }
  setMode(mode,route=null){
    this.route=route;
    if(mode==='fly'){
      this.elapsed=0;
      this.guided=true;
      this.pristine=false;
      this.seek(0);
    }else{
      if(mode==='orbit')this.center();
      this.guided=false;
    }
    this.mode=mode;
  }
  center(){
    const [x,y,z]=this.target.map((v,i)=>v-this.view.position[i]);
    if(this.radius<.35){this.reset();return}
    this.view.yaw=Math.atan2(x,z);
    this.view.pitch=Math.atan2(y,Math.hypot(x,z));
  }
  rotate(dx,dy){
    const v=this.view;
    this.guided=false;
    this.pristine=false;
    const yaw=v.yaw+dx, pitch=clamp(v.pitch-dy,-1.553,1.553);
    if(this.mode==='orbit')this.view=orbit(this.target,this.radius,yaw,pitch,v.fov);
    else Object.assign(v,{yaw,pitch});
  }
  fly(forward,side=0,up=0){
    this.pristine=false;
    this.guided=false;
    const v=this.view;
    if(side||up||this.radius-forward<.32||this.mode!=='orbit')this.mode='fly';
    const f=direction(v.yaw,v.pitch);
    const r=[Math.cos(v.yaw),0,-Math.sin(v.yaw)];
    v.position=v.position.map((x,i)=>clamp(x+forward*f[i]+side*r[i]+(i===1?up:0),-47,47));
  }
  tick(dt,keys,playing){
    const diff=(p,n)=>Number(keys.has(p))-Number(keys.has(n));
    const f=diff('w','s'),r=diff('d','a'),u=diff('e','q');
    if(f||r||u){
      const step=dt*(keys.has('shift')?4:1.02)*clouds[this.id].distance/8.92;
      this.mode='fly';
      this.fly(f*step,r*step,u*step);
      return true;
    }
    if(this.guided&&playing){
      this.seek(this.elapsed+dt);
      return true;
    }
    return false;
  }
}
