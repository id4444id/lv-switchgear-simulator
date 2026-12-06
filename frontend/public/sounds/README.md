# 音效资源目录

此目录用于存放操作音效文件。当前仓库只有说明文件，没有录音；本构建应保持静音，不发起不存在的音频请求。

## 可用资源清单

`frontend/src/utils/soundAssets.ts` 是构建内明确的可用音频清单，当前为空 `{}`。下表只是候选文件与稳定键名的说明，不代表文件已安装。

加入具有明确使用授权的真实录音后，先放入本目录，再将其登记至清单，例如：

```ts
export const soundAssets: Readonly<Record<string, string>> = Object.freeze({
    button_click: '/sounds/button-click.mp3',
});
```

只有清单中的键会预加载或直接播放。未登记键静默跳过，不创建 Audio、不尝试探测路径；`getSoundForAction` 的原有键名及播放接口保持不变。并发预载与首次播放共享加载，成功或失败会清除加载超时和事件处理器。加载错误、超时或不可解码条目在本页生命周期中不再请求；浏览器自动播放权限拒绝不视为资源损坏，后续用户手势仍可重试。变更清单后需重新构建。

## 所需音效列表

| 文件名 | 说明 | 推荐来源 |
|--------|------|----------|
| `button-click.mp3` | 按钮点击音 | CC0 / freesound.org |
| `breaker-close.mp3` | 断路器合闸 | 机械金属碰撞声 |
| `breaker-open.mp3` | 断路器分闸 | 弹簧释放声 |
| `charge-pump.mp3` | 储能泵浦音 | 循环机械声 |
| `charge-complete.mp3` | 储能完成 | 单次金属卡扣声 |
| `rack-slide.mp3` | 滑轨滑动 | 金属摩擦声 |
| `rack-click.mp3` | 卡位到位 | 清脆金属碰撞 |
| `switch-rotate.mp3` | 旋转开关 | 旋钮机械声 |
| `loto-attach.mp3` | LOTO 挂牌 | 锁扣闭合声 |
| `loto-detach.mp3` | LOTO 摘牌 | 锁扣开启声 |
| `failure-buzz.mp3` | 失败蜂鸣 | 简短警示音 |
| `warning-beep.mp3` | 警告提示 | 双音提示 |

## 音效格式要求

- 格式: MP3 (兼容性最好)
- 采样率: 44.1kHz
- 时长: 0.1 - 2 秒
- 音量: 归一化到 -6dB

## 临时方案

在音效文件就绪之前，保持可用清单为空；`SoundManager` 不发出音频网络请求，训练流程继续正常运行。不要用返回 HTML 的 HTTP 200 代替真实音频文件。

## 推荐免费资源

- [Freesound.org](https://freesound.org) - CC0 / CC-BY 音效
- [Mixkit](https://mixkit.co/free-sound-effects/) - 免费商用
- [Pixabay Sounds](https://pixabay.com/sound-effects/) - 免费商用
