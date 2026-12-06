/** Camera navigation only: smooth requests, with user orbit taking ownership. */
import {useRef,useEffect,useMemo} from 'react';
import {useThree,useFrame} from '@react-three/fiber';
import {OrbitControls} from '@react-three/drei';
import type {OrbitControls as OrbitControlsImpl} from 'three-stdlib';
import * as THREE from 'three';
interface DemoCameraControllerProps {
 targetPosition:[number,number,number]|null;demoMode:boolean;zoomIn?:boolean;rotationY?:number;
 requestSequence?:number;onUserNavigation?:()=>void;
 /** 示范子动作的世界坐标特写；为空时保持柜前宽景。 */
 focusPoint?:[number,number,number]|null;focusDistance?:number;focusSide?:number;focusKey?:string;
}
const defaultTarget=new THREE.Vector3(0,1,0);
export function DemoCameraController({targetPosition,demoMode,zoomIn=false,rotationY=0,requestSequence=0,onUserNavigation,focusPoint=null,focusDistance=1.6,focusSide=0,focusKey=''}:DemoCameraControllerProps){
 const {camera,size,invalidate}=useThree();
 const defaultCameraPos=useMemo(()=>new THREE.Vector3(0,28,36).multiplyScalar(Math.max(1,1.5/(size.width/Math.max(1,size.height)))),[size.width,size.height]);
 const controlsRef=useRef<OrbitControlsImpl|null>(null),userOwned=useRef(false),lastRequest=useRef(requestSequence),moving=useRef(false);
 const target=useRef(new THREE.Vector3()),destination=useRef(new THREE.Vector3());
 const x=targetPosition?.[0]??null,z=targetPosition?.[2]??null;
 const fx=focusPoint?.[0]??null,fy=focusPoint?.[1]??null,fz=focusPoint?.[2]??null;
 useEffect(()=>{
  const explicit=requestSequence!==lastRequest.current;lastRequest.current=requestSequence;
  if(userOwned.current&&!explicit)return;
  if(explicit)userOwned.current=false;
  if(demoMode&&x!==null&&z!==null){
   const closeup=fx!==null&&fy!==null&&fz!==null;
   target.current.set(closeup?fx:x,closeup?fy:1,closeup?fz:z);
   if(closeup){
    const forwardX=Math.sin(rotationY),forwardZ=Math.cos(rotationY);
    const rightX=Math.cos(rotationY),rightZ=-Math.sin(rotationY);
    destination.current.set(fx+forwardX*focusDistance+rightX*focusSide,Math.max(.85,fy+.32),fz+forwardZ*focusDistance+rightZ*focusSide);
   }else if(zoomIn)destination.current.set(x+Math.sin(rotationY)*8,4,z+Math.cos(rotationY)*8);
   else destination.current.set(x,12*Math.max(1,size.height/Math.max(1,size.width)),z+Math.cos(rotationY)*23*Math.max(1,size.height/Math.max(1,size.width)));
  }else{target.current.copy(defaultTarget);destination.current.copy(defaultCameraPos);}
  moving.current=true;invalidate();
 },[camera,x,z,fx,fy,fz,focusDistance,focusSide,focusKey,demoMode,zoomIn,rotationY,requestSequence,defaultCameraPos,size.width,size.height,invalidate]);
 useFrame((_,delta)=>{
  const controls=controlsRef.current;if(!controls||!moving.current)return;
  const alpha=1-Math.exp(-7*Math.min(delta,.1));
  camera.position.lerp(destination.current,alpha);controls.target.lerp(target.current,alpha);controls.update();
  if(camera.position.distanceToSquared(destination.current)<.0001&&controls.target.distanceToSquared(target.current)<.0001){camera.position.copy(destination.current);controls.target.copy(target.current);controls.update();moving.current=false;}
  else invalidate();
 });
 return <OrbitControls ref={controlsRef} enablePan enableZoom enableRotate rotateSpeed={.8} minDistance={focusPoint?0.8:5} maxDistance={130} minPolarAngle={Math.PI*.12} maxPolarAngle={Math.PI*.48} onStart={()=>{userOwned.current=true;moving.current=false;onUserNavigation?.();}}/>;
}
export default DemoCameraController;
