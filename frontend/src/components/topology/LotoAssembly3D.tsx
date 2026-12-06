import { useRef, useState, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getSimBridge } from '../../bridge';
import { Label } from './MasterpactFace3D';
export function LotoAssembly3D({deviceId,prepared,bodyDepth}: {deviceId:string;prepared:boolean;bodyDepth:RefObject<number>}) {
    const bridge=getSimBridge(), record=bridge.getState().lotoRecords?.[deviceId];
    const locked=bridge.getState().breakers[deviceId]?.tag_LOTO === 'ON';
    const assembly=useRef<THREE.Group>(null), shackle=useRef<THREE.Group>(null), anchor=useRef<THREE.Group>(null);
    const mode=locked ? 'locked' : prepared ? 'prepared' : 'tray';
    const [initial] = useState<[number,number,number]>(()=>mode === 'tray' ? [.6,.54,.45] : [.13,1.16,mode === 'prepared' ? .58 : .39]);
    useFrame((_,delta)=>{
        if(bridge.isPaused())return;
        const depth=bodyDepth.current;
        if(anchor.current)anchor.current.position.z=depth;
        const target=new THREE.Vector3(...(mode === 'tray' ? [.6,.54,.45] : [.13,1.16,(mode === 'prepared' ? .58 : .39)+depth]));
        if(assembly.current)assembly.current.position.lerp(target,Math.min(1,delta*5));
        if(shackle.current){shackle.current.position.y+=((mode === 'locked' ? 0 : .045)-shackle.current.position.y)*Math.min(1,delta*8);shackle.current.rotation.z+=((mode === 'locked'?0:.5)-shackle.current.rotation.z)*Math.min(1,delta*8);}
    });
    if(!bridge.getDeviceProfile(deviceId)?.capabilities.loto)return null;
    return <group>
        <group ref={anchor}><mesh position={[.13,1.25,.36]}><torusGeometry args={[.017,.006,8,16]}/><meshStandardMaterial color="#9da9ac" metalness={.7}/></mesh><mesh position={[.13,1.25,.35]}><boxGeometry args={[.06,.045,.009]}/><meshStandardMaterial color="#677580"/></mesh></group>
        <mesh position={[.6,.42,.35]}><boxGeometry args={[.24,.025,.27]}/><meshStandardMaterial color="#31495e"/></mesh>
        <group ref={assembly} position={initial}>
            <mesh><boxGeometry args={[.075,.075,.035]}/><meshStandardMaterial color={locked?'#d4a638':'#ac9656'} metalness={.5} roughness={.4}/></mesh>
            <group ref={shackle}>
                <mesh position={[0,.062,0]}><torusGeometry args={[.027,.006,8,20,Math.PI]}/><meshStandardMaterial color="#ccd4d6" metalness={.8} roughness={.25}/></mesh>
                {[-1,1].map(side=><mesh key={side} position={[side*.027,.043,0]}><cylinderGeometry args={[.006,.006,.04,10]}/><meshStandardMaterial color="#ccd4d6" metalness={.8}/></mesh>)}
            </group>
            <mesh position={[0,-.13,.009]}><boxGeometry args={[.16,.19,.008]}/><meshStandardMaterial color="#b92333"/></mesh>
            <mesh position={[0,-.047,.012]}><torusGeometry args={[.014,.003,6,12]}/><meshStandardMaterial color="#e0bf72"/></mesh>
            <Label text={`${locked?'禁止合闸':prepared?'待确认':'锁牌收管'}\n${record?.workId ?? deviceId}\n${record?.ownerRole ?? '教学锁牌'}`} at={[0,-.13,.015]} size={[.15,.16]} background="#b92333"/>
        </group>
    </group>;
}
