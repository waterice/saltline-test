# Saltline · 断潮

在雨中的集装箱港区，对抗八台重型机甲。采用参考 CS:GO 的单人歼灭规则，重视血量、护甲、掩体、短点射和换弹时机。机甲造型参考《环太平洋》，具有宽肩装甲、胸口反应炉、机械关节与臂炮。

## 开始游戏

下载单文件 HTML，用桌面 Chrome 打开，点击「开始围歼」。三分钟内击毁全部八台机甲获胜，玩家生命归零或计时结束判负。[下载游戏](https://github.com/waterice/saltline-test/raw/refs/heads/main/index.html?download=1)

![机甲交战中的生命、护甲与回合计时](docs/screenshots/mech-combat.jpg)

当前游戏文件为 1,607,835 字节，约 1.61 MB，模型和音效均包含在游戏内。

## 战斗规则

| 项目 | 规则 |
| --- | --- |
| 玩家 | 100 生命、100 护甲，生命和护甲随受击消耗，每局重新发放 |
| 对手 | 8 台机甲，每台 150 生命、50 护甲，有独立的血条与护甲条 |
| 步枪 | 30 发弹匣、90 发备用弹，600 发/分钟，换弹 2.3 秒 |
| 命中伤害 | 躯干基础伤害 34，头部三倍，四肢 0.75 倍 |
| 护甲 | 吸收适用伤害的一半，护甲耗尽后剩余伤害扣除生命；腿部命中绕过护甲 |
| 射击姿态 | 移动射击散布增大，蹲伏更稳定，持续射击产生后坐力 |
| 敌人攻击 | 机甲会移动、追击并用臂炮还击，蓄能约 0.8 秒后发射，单次命中造成 12 点基础伤害 |
| 掩体 | 射线受场景遮挡，集装箱和墙面可挡住火力；敌人血条随视野和遮挡显示 |
| 胜负 | 单局 180 秒，击毁全部机甲获胜，玩家生命归零或超时判负 |
| 生命恢复 | 本局生命持续累积损伤，开始新一局时恢复 |

| 操作 | 按键 |
| --- | --- |
| 移动与观察 | WASD 与鼠标 |
| 开火与瞄准 | 鼠标左键与右键 |
| 换弹 | R |
| 跳跃、冲刺、蹲伏 | Space、Shift、C |
| 暂停 | Esc 或 P |

暂停菜单可重新开始或回到标题页。标题页也提供原版中继任务入口。

## 编辑机甲

模型由 Blender 脚本制作，可在 Blender 中打开并修改。[可编辑场景](model/jaeger.blend) · [建模及导出脚本](tools/make_jaeger.py)

保留场景中的机身、头部、双臂和双腿物体名称。保存后，在仓库根目录导出网格并重新打包游戏。

```sh
blender --background model/jaeger.blend --python tools/make_jaeger.py -- --from-scene
python3 tools/build_combat.py
```

如果直接修改建模脚本，运行 `blender --background --python tools/make_jaeger.py -- --blend` 可重新生成模型与 Blender 场景，然后再次打包游戏。

规则和战斗逻辑集中在源文件中，UI 样式单独保存。构建后模型、逻辑与样式都内嵌在根目录 HTML 中，支持离线运行。[战斗源码](src/mech-combat.js) · [界面样式](src/mech-ui.css) · [构建脚本](tools/build_combat.py)

## 来源

本仓库 fork 自 Megasu 保存的《Saltline》中文版，基于提交 `d810783`。构建脚本从本地 Git 历史读取该版本，重新打包请使用完整的 Git 克隆。原作由 Felix Rieseberg 展示。上游存档附 MIT 声明，并注明原作授权尚待核实。Three.js 的许可保存在第三方声明中。[上游中文存档](https://github.com/Megasu/jimao-3a-game/tree/d8107837b3c834d7df3267be1824023cddfea895) · [原作](https://claude.ai/artifact/BGY1SztrAYcJQHSsnHHGmp) · [第三方声明](THIRD_PARTY_NOTICES.md)
