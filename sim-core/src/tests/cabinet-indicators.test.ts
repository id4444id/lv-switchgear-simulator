import { loadFrontendPure } from './helpers/loadFrontendPure';
const { cabinetIndicator: indicator } = loadFrontendPure('config/cabinetIndicators.ts');
test('固定开关合分由 switches 派生，不再因 breakers 缺项而一直显示分闸', () => {
    expect(indicator('2AA5',{}, {'2AA5':{contact:'CLOSED'}},{})).toEqual({contact:'CLOSED'});
    expect(indicator('2AA5',{}, {'2AA5':{contact:'OPEN'}},{})).toEqual({contact:'OPEN'});
});
test('ATS 输出指示由隔离器接点派生，选择应急源本身不等于输出已合', () => {
    expect(indicator('3AA7',{},{},{'3AA7':{selectedSource:'EMERGENCY',contacts:{OUTPUT_ISOLATOR:'OPEN'}}})).toEqual({contact:'OPEN'});
    expect(indicator('3AA7',{},{},{'3AA7':{selectedSource:'EMERGENCY',contacts:{OUTPUT_ISOLATOR:'CLOSED'}}})).toEqual({contact:'CLOSED'});
});
test('抽出式断路器保留真实档位和挂牌，固定设备不生成伪抽架字段', () => {
    const breaker={contact:'OPEN',pos:'DISCONNECTED',tag_LOTO:'ON'};
    expect(indicator('1AA0',{'1AA0':breaker},{},{})).toEqual(breaker);
    expect(indicator('2AA5',{}, {'2AA5':{contact:'CLOSED'}},{})).not.toHaveProperty('pos');
});
