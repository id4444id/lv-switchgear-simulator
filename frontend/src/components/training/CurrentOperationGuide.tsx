import type { CourseDefinition, CourseView, SessionInput } from 'lv-switchgear-sim-core';
import { OP_LABELS } from '../hmi/reviewLabels';
import './currentOperationGuide.css';

import { currentInstruction, instructionDevice } from './operationGuidance';
import { getSimBridge } from '../../bridge';
const directions: Record<string,string> = {
    BREAKER_OPEN:'点击设备面板上的 Push OFF 分闸按钮，观察主触头变为分闸。',
    BREAKER_CLOSE:'点击设备面板上的 Push ON 合闸按钮；若被拒绝，按面板显示的原因处理。',
    BREAKER_CHARGE:'操作设备面板的储能手柄，等待储能状态完成。',
    BREAKER_RACK_IN:'按摇入控件的提示完成准备与操作，每次移动一档，再核对位置指示。',
    BREAKER_RACK_OUT:'按摇出控件的提示完成准备与操作，每次移动一档，再核对位置指示。',
    KEY_REMOVE:'在“钥匙联锁”区先转至拔出位，再拔出钥匙，核对钥匙已在操作人手中。',
    KEY_INSERT:'在“钥匙联锁”区先将钥匙对位，再插入；按面板提示完成后续档位操作。',
    LOTO_ATTACH:'在设备面板的锁牌区悬挂锁牌，核对所属作业与挂牌状态。',
    LOTO_REMOVE:'在设备面板的锁牌区核对解除条件，再摘除锁牌。',
    SWITCH_CLOSE:'旋转固定式开关至闭合位，核对面板返回 ON。',
    SWITCH_OPEN:'旋转固定式开关至断开位，核对面板返回 OFF。',
    SWITCH_ON:'旋转固定式开关至闭合位，核对面板返回 ON。',
    SWITCH_OFF:'旋转固定式开关至断开位，核对面板返回 OFF。',
    ATS_SET_SOURCE:'在 ATS 面板核对目标电源有压，再选择常用或应急源。',
    ATS_CLOSE_OUTPUT:'确认 ATS 输出隔离位闭合，观察输出接触器指示。',
    ATS_OPEN_OUTPUT:'断开 ATS 输出隔离位，核对输出已失电。',
};
export function CurrentOperationGuide({course,definition,paused,onLocate,onControl}:{
    course:CourseView|null;definition?:CourseDefinition;paused:boolean;onLocate:(input?:SessionInput)=>void;onControl:(action:'PLAY'|'PAUSE'|'ADVANCE')=>void;
}) {
    if(!course?.policy.hints || !definition) return null;
    const step=definition.steps.find(item=>item.id===course.stepId);
    const instruction=currentInstruction(course,definition);
    const input=instruction?.input;
    const index=step?.instructions.findIndex(item=>item.id===instruction?.id)??-1;
    const action=input?.kind==='COMMAND'?input.action.type:undefined;
    const bridge= getSimBridge();
    const check=input?.kind==='SUBMIT_CHECK'?bridge.getChecks().find(item=>item.id===input.checkId):undefined;
    const service=input?.kind==='SERVICE_CONFIRM'||input?.kind==='SERVICE_RESTART'?bridge.getServices().find(item=>item.branchId===input.serviceId):undefined;
    const title=action?OP_LABELS[action]??'执行设备操作':input?.kind==='SUBMIT_CHECK'?'提交独立检查':input?.kind==='START_GENERATOR'?'启动发电机':input?.kind==='SERVICE_CONFIRM'||input?.kind==='SERVICE_RESTART'?'核对物业服务':input?.kind==='ADVANCE_TIME'?'观察状态变化':instruction?.input? '完成当前课程操作' : step?.title ?? '核对设备与供电条件';
    const detail=action?directions[action]??'打开对应操作区，按控件提示核对条件并操作。':input?.kind==='SUBMIT_CHECK'?`提交独立检查：${check?.title??'本项检查'}。设备操作后还需独立确认；已在左侧“作业检查与确认”定位本项，核对后提交。`:input?.kind==='START_GENERATOR'?'油机启动请求已提交；等待油机就绪后本步自动完成，观察油机状态条。':input?.kind==='SERVICE_CONFIRM'||input?.kind==='SERVICE_RESTART'?`在“监测”页核对${service?.label??'物业服务'}：${input.kind==='SERVICE_CONFIRM'?'确认恢复条件':'重启设备'}；完成后观察可用性。`:input?.kind==='ADVANCE_TIME'?'观察课程要求的状态变化，按课程工作区的时间控制继续。':instruction?.input?'前往当前操作区，按课程说明完成本项操作。':'观察设备状态或供电条件；条件满足后本步自动完成。';
    return <section className="current-operation-guide" aria-label="当前操作引导" data-instruction-id={instruction?.id}>
        <div className="operation-guide-copy" aria-live="polite" aria-atomic="true">
            <span className="operation-guide-progress">{course.complete?'课程完成':`步骤 ${course.stepIndex+1}/${course.totalSteps}${index>=0?` · 动作 ${index+1}/${step?.instructions.length}`:''}`}</span>
            <strong>{course.complete?'本课程操作与目标已完成':`${instructionDevice(input,course.deviceId)??''} · ${title}`}</strong>
            <p>{course.complete?'可查看记录与复盘。':paused?'会话已暂停，请先点击“继续训练”。':course.awaitingCondition?'操作已提交，正在等待设备或供电条件满足，请观察状态变化。':detail}</p>
            {course.failure && <p role="alert">{course.failure}</p>}
        </div>
        {!course.complete && <div className="operation-guide-actions">
            <button className="guide-locate" onClick={()=>onLocate(input)}>{input?.kind==='SUBMIT_CHECK'?'前往本项检查':'前往操作位置'}</button>
            {course.policy.automatic && <>
                <button disabled={paused} onClick={()=>onControl(course.playing?'PAUSE':'PLAY')}>{course.playing?'暂停示范':'连续示范'}</button>
                <button disabled={paused||course.playing||course.awaitingCondition} onClick={()=>onControl('ADVANCE')}>示范本步后暂停</button>
            </>}
        </div>}
    </section>;
}
