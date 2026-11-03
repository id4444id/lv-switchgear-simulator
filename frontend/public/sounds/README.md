# 音效资源目录

此目录用于存放操作音效文件。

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

在音效文件就绪之前，`SoundManager` 会静默失败（不影响功能）。

## 推荐免费资源

- [Freesound.org](https://freesound.org) - CC0 / CC-BY 音效
- [Mixkit](https://mixkit.co/free-sound-effects/) - 免费商用
- [Pixabay Sounds](https://pixabay.com/sound-effects/) - 免费商用
