import {useRef,useState,useCallback,type RefObject} from 'react';import {Html} from '@react-three/drei';import {useFrame} from '@react-three/fiber';import {Group,Vector3} from 'three';
import type {SupplyObservationFocus} from './supplyObservationFocus';
import type {SupplyObservation} from './supplyObservationProjection';import './supplyObservations3D.css';
const colors={SUPPLIED:'#7dded0',NOT_SUPPLIED:'#f0c677',UNKNOWN:'#cbd5e1'};const labels={SUPPLIED:'已见供电',NOT_SUPPLIED:'未见供电',UNKNOWN:'供电未知'};const services:Record<string,string>={SUPPLIED:'支路已有供电',PENDING_RECOVERY:'服务待恢复',AVAILABLE:'服务可用',INTERRUPTED:'服务中断',UNKNOWN:'服务未知'};
export function SupplyObservationLabel({observation,selected,onSelect,onDismiss,scopeKey,containerRef,focusController}:{observation:SupplyObservation;selected:boolean;onSelect:()=>void;onDismiss:()=>void;scopeKey:string;containerRef:RefObject<HTMLDivElement|null>;focusController?:SupplyObservationFocus}){
 const summary=useCallback((node:HTMLButtonElement|null)=>{if(node)return focusController?.register(scopeKey,observation.id,node,!selected);},[selected,scopeKey,observation.id,focusController]);
 const dismiss=()=>onDismiss();
 return <div ref={containerRef} className={`supply-observation${selected?' selected':''}`} data-observation-id={observation.id} data-observation-session={scopeKey} data-observed-supply={observation.supply} style={{color:colors[observation.supply]}}>
 <button ref={summary} type="button" className="supply-observation-summary" aria-expanded={selected} aria-controls={`supply-details-${observation.id}`} onClick={event=>{event.stopPropagation();if(selected)dismiss();else onSelect();}}>{observation.label} · {labels[observation.supply]}</button>
 {selected&&<section id={`supply-details-${observation.id}`} className="supply-observation-details" aria-label={`${observation.label}可观察详情`}><p>观测节点：{observation.nodeId} · 来源：{observation.source??'未核或当前未供电'}</p>
 {observation.generator&&<><p>运行：{observation.generator.running} · 就绪：{observation.generator.ready}</p><p>阶段：{observation.generator.phase}</p><p>源端供电不等于ATS或负荷已送达；运行不等于就绪。</p></>}
 {observation.services.length?<><p>关联服务（主挂接区域；实际路径单列）：</p><ul>{observation.services.map(s=><li key={s.id}>{s.label}：{services[s.status]??'未知'} · {s.fedBy}</li>)}</ul></>:<p>本区域未配置独立服务观测；不能据此证明末端已恢复。</p>}
 <p>仅显示当前可观察事实，不判定故障根因；未见供电不代替独立验电。</p><button type="button" onClick={event=>{event.stopPropagation();dismiss();}}>收起区域详情</button></section>}
 </div>;
}
export function SupplyObservation3D({observation,position,selected,onSelect,onDismiss,scopeKey,focusController}:{focusController?:SupplyObservationFocus;scopeKey:string;observation:SupplyObservation;position:[number,number,number];selected:boolean;onSelect:()=>void;onDismiss:()=>void}){
 const anchor=useRef<Group>(null),label=useRef<HTMLDivElement>(null),world=useRef(new Vector3()),clamp=useRef({time:-1,x:0,y:0});
 useFrame(({camera,gl,clock})=>{if(anchor.current&&label.current){anchor.current.getWorldPosition(world.current);const focusWithin=label.current.contains(label.current.ownerDocument.activeElement),returning=focusController?.isReturnTarget(scopeKey,observation.id)??false;
   label.current.style.visibility=selected||focusWithin||returning||camera.position.distanceTo(world.current)<58?'visible':'hidden';
   if(!selected&&(clamp.current.x||clamp.current.y)){label.current.style.transform='';clamp.current.x=0;clamp.current.y=0;}
   if(selected&&clock.elapsedTime-clamp.current.time>.2){const box=label.current.getBoundingClientRect(),bounds=gl.domElement.getBoundingClientRect(),left=box.left-clamp.current.x,right=box.right-clamp.current.x,top=box.top-clamp.current.y,bottom=box.bottom-clamp.current.y;
     const x=left<bounds.left+6?bounds.left+6-left:right>bounds.right-6?bounds.right-6-right:0,y=top<bounds.top+6?bounds.top+6-top:bottom>bounds.bottom-34?bounds.bottom-34-bottom:0;
     label.current.style.transform=`translate(${x}px,${y}px)`;clamp.current={time:clock.elapsedTime,x,y};
   }
 }});
 const dismiss=()=>{if(focusController)focusController.request(scopeKey,observation.id,onDismiss);else onDismiss();};
 return <group ref={anchor} position={position}><Html center><SupplyObservationLabel observation={observation} selected={selected} onSelect={onSelect} onDismiss={dismiss} scopeKey={scopeKey} containerRef={label} focusController={focusController}/></Html></group>;
}
export function SupplyObservations3D({generator,position,selectedDeviceId,sessionKey,onClearDevice,focusController}:{focusController?:SupplyObservationFocus;generator:SupplyObservation;position:[number,number,number];selectedDeviceId:string|null;sessionKey:string;onClearDevice:()=>void}){
 const context=`${sessionKey}/${selectedDeviceId??''}`;const [selection,setSelection]=useState({context,open:false});
 // Guarded adjustment prevents a previously opened GEN detail reappearing after a later cabinet is cleared.
 if(selection.context!==context)setSelection({context,open:false});
 return <SupplyObservation3D focusController={focusController} scopeKey={sessionKey} observation={generator} position={position} selected={selection.context===context&&selection.open} onSelect={()=>{onClearDevice();setSelection({context:`${sessionKey}/`,open:true});}} onDismiss={()=>setSelection({context,open:false})}/>;
}

export function SupplyObservationsDock({observations,selectedDeviceId,sessionKey,onSelect,onClear,focusController}:{observations:SupplyObservation[];selectedDeviceId:string|null;sessionKey:string;onSelect:(id:string)=>void;onClear:()=>void;focusController:SupplyObservationFocus}) {
 const context=`${sessionKey}/${selectedDeviceId??''}`;
 const [gen,setGen]=useState({context,open:false});
 if(gen.context!==context)setGen({context,open:false});
 return <div className="supply-observations-dock" aria-label="区域与发电机供电观察">{observations.map(observation=><DockItem key={observation.id} observation={observation} selected={observation.id==='GEN'?gen.context===context&&gen.open:selectedDeviceId===`${observation.id.slice(1)}AA0`} scopeKey={sessionKey} focusController={focusController} onSelect={()=>{if(observation.id==='GEN'){onClear();setGen({context:`${sessionKey}/`,open:true});}else onSelect(`${observation.id.slice(1)}AA0`);}} onDismiss={()=>focusController.request(sessionKey,observation.id,()=>{onClear();setGen({context:`${sessionKey}/`,open:false});})}/>)}</div>;
}
function DockItem(props:Omit<Parameters<typeof SupplyObservationLabel>[0],'containerRef'>){const ref=useRef<HTMLDivElement>(null);return <SupplyObservationLabel {...props} containerRef={ref}/>;}
