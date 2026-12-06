import {useRef} from 'react';
import {useFrame} from '@react-three/fiber';
import {Html} from '@react-three/drei';
import {getSimBridge} from '../../bridge';
import {selectInspectionFocus,useInspectionFocus} from '../../store/inspectionFocus';

/** A single schematic anchor per selected device. Reading a point still requires its formal 2D control. */
export function DiagnosticPoints3D({deviceId,position}:{deviceId:string;position:[number,number,number]}){
 const bridge=getSimBridge(),focus=useInspectionFocus(),menu=useRef<HTMLDetailsElement>(null);
 const options=bridge.getDiagnosticCheckOptions(deviceId).filter(point=>!point.toolId?.startsWith('voltage-tool'));
 useFrame(({gl})=>{
  const node=menu.current,list=node?.querySelector<HTMLElement>('.diagnostic-point-list');if(!node?.open||!list)return;
  const bounds=gl.domElement.getBoundingClientRect(),anchor=node.getBoundingClientRect();
  const width=Math.min(260,Math.max(1,bounds.width-20));list.style.width=`${width}px`;list.style.maxHeight=`${Math.max(80,Math.min(250,bounds.height-64))}px`;
  const height=list.getBoundingClientRect().height,left=Math.max(bounds.left+8,Math.min(anchor.right+8,bounds.right-width-8)),top=Math.max(bounds.top+8,Math.min(anchor.top,bounds.bottom-height-40));
  list.style.left=`${left-anchor.left}px`;list.style.top=`${top-anchor.top}px`;
 });
 if(!options.length)return null;
 return <group position={position} name={`diagnostic-point-anchor-${deviceId}`}>
  <mesh><sphereGeometry args={[.055,12,8]}/><meshStandardMaterial color="#67b7df" emissive={focus?.kind==='DIAGNOSTIC'&&focus.deviceId===deviceId?'#17698a':'#000000'}/></mesh>
  <Html center position={[0,.18,0]} zIndexRange={[3,0]}><details ref={menu} className="diagnostic-point-menu" data-diagnostic-anchor={deviceId} onPointerDown={event=>event.stopPropagation()}>
   <summary>{deviceId} · 查看检查点（{options.length}）</summary>
   <div className="diagnostic-point-list"><p>设备示意定位 · 只读教学测点。选择后在工作台检查，不直接执行测量或签发验电证据。</p>
   {options.map(point=><button type="button" key={point.pointId} data-select-diagnostic-point={point.pointId} aria-pressed={focus?.kind==='DIAGNOSTIC'&&focus.pointId===point.pointId&&focus.epoch===bridge.getSafetyEpoch()} onClick={event=>{event.stopPropagation();selectInspectionFocus({kind:'DIAGNOSTIC',epoch:bridge.getSafetyEpoch(),deviceId,pointId:point.pointId});if(menu.current)menu.current.open=false;}}>{point.label}</button>)}
   </div>
  </details></Html>
 </group>;
}
