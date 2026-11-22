# Saltline · 橙翼试飞场

一份可以双击离线玩的《Saltline》测试版。雨中的港区多了一只橙白色机械飞鸥，模型在 Blender 里制作，飞行和命中反馈由浏览器中的 Three.js 驱动。

## 试玩

下载游戏文件，在桌面 Chrome 中打开。标题页选择「试飞：橙翼」，用鼠标瞄准、左键射击，依次命中三架试飞靶。原版的三座中继和撤离任务可从「原版行动」进入。[下载单文件 HTML](https://github.com/waterice/saltline-test/raw/refs/heads/main/index.html?download=1)

![在四号泊位瞄准橙翼靶机](docs/screenshots/orange-wing.jpg)

单文件游戏为 1,449,322 字节，比上游中文版增加 23,615 字节，其中飞鸥模型数据占 13,246 字节。

## 改一只自己的飞鸥

- 用 Blender 打开可编辑模型。机身和双翼分别叫 `body`、`wingL`、`wingR`，请保留这三个名称。可以移动顶点或改材质颜色，两翼会绕各自的原点摆动。[gull.blend](model/gull.blend)
- 在仓库根目录运行下面两行，就可以把 Blender 中保存的形状导入游戏。刷新或重新打开网页即可试飞。

```sh
blender --background model/gull.blend --python tools/make_gull.py -- --from-scene
python3 tools/build_trial.py
```

如果习惯用代码建模，可以修改生成脚本，然后运行 `blender --background --python tools/make_gull.py`、`python3 tools/build_trial.py`。游戏只需最终生成的 HTML。[模型生成脚本](tools/make_gull.py) · [试飞玩法](src/gull-trial.js)

## 来源

本仓库 fork 自 Megasu 保存的《Saltline》中文版，基于提交 `d810783`。构建脚本从本地 Git 历史读取该版本，因此重新打包游戏请使用完整的 Git 克隆。原作由 Felix Rieseberg 展示。上游存档附有 MIT 声明，并注明原作授权尚待核实。Three.js 的许可保存在第三方声明中。[上游中文存档](https://github.com/Megasu/jimao-3a-game/tree/d8107837b3c834d7df3267be1824023cddfea895) · [原作](https://claude.ai/artifact/BGY1SztrAYcJQHSsnHHGmp) · [第三方声明](THIRD_PARTY_NOTICES.md)
