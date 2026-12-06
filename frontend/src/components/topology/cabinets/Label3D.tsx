/**
 * 3D 标签组件
 */

import { Html } from '@react-three/drei';

interface Label3DProps {
    position: [number, number, number];
    text: string;
    color?: string;
    size?: 'sm' | 'md' | 'lg';
    highlight?: boolean;
    primary?: boolean;
}

export function Label3D({ position, text, color = '#fff', size = 'md', highlight = false, primary = false }: Label3DProps) {
    const fontSize = size === 'sm' ? '8px' : size === 'lg' ? '13px' : '10px';
    return (
        <Html position={position} center style={{ pointerEvents: 'none' }}>
            <div className={`scene-label scene-label-${size} ${highlight ? 'highlighted' : ''} ${primary ? 'primary-label' : ''}`} style={{
                color: highlight ? '#fbbf24' : color, fontSize, fontWeight: 600,
                textShadow: highlight ? '0 0 6px #fbbf24' : '0 1px 2px rgba(0,0,0,0.8)',
                whiteSpace: 'pre', textAlign: 'center', lineHeight: 1.1,
            }}>{text}</div>
        </Html>
    );
}
