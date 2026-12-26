# 落袋 · 3D 中式台球

在 9 英尺中式球台上打八球或九球。没有存档时默认用俯视镜头开启中式九球人机对战。已有存档会恢复原来的镜头。支持本地双人、联机和三档人机难度。

## 音效实验

本分支在 `experiment/startup-touch-tactics` 的 `aa075f8` 上更换声音与混音逻辑。球桌、球、界面布局、物理、人机和房间协议保持原样。七组 OpenAI Sound 原创素材与原有 KVV Audio 录音一起制成一个离线音效包。没有新增运行时依赖。

按原来的音效按钮开关声音。按钮获得键盘焦点后按 ↑ / ↓ 每次调节 10%，范围 10% 至 100%，静音仍用按钮。开关与音量仅在当前浏览器中记住。手机仍可使用系统音量键。详见[声音清单、实测和复验步骤](bench/SOUND.md)。

## 上一轮专项实验

上一轮从 `main` 的 `ba300d3` 起步，调整计分牌、对局菜单、联机、回放和触屏控制，优化离线安装、物理初筛与电脑攻防。原有玩法、渲染资源和使用入口保留。未部署或变更默认分支。

[专项报告与复验命令](bench/REVIEW.md) · [计分牌前后对照](bench/ui/portrait.jpg) · [对局菜单前后对照](bench/ui/menu.jpg)

上一轮 247 项测试通过。下载量和部分 CPU 工作量降低，首次绘制与长帧仍是限制。帧间隔来自 Mac 上模拟触屏的 Chrome，出杆测试和留出局面详见报告。下文原有的版本与复验数据指该轮之前的基线。

## 启动

使用 Node.js 22.12+ 或 24+。

```bash
npm ci
npm run dev
```

在浏览器打开终端显示的本地地址。需要 WebGL 2。

## 版本与复验

默认分支 `main` 使用优化后的 JavaScript 物理和人机搜索。玩家和电脑共用同一套物理模型。此次修复高速薄切漏判，减少空闲碰撞检查，并让人机在防守时判断对手能否直接碰到合法球，在思考时间不足时优先验证制胜球。

| 版本 | 原实验提交 | 核对方法 |
|---|---|---|
| 原始基线 | `b23bb6658ad84b1b7897b0d60df444aebf00e9ec` | `baseline` 分支的文件树为 `f451d7414f5009f761e9d70519ec6079e3f55b0b` |
| 五次修复与回归测试 | `04d1169480e7771a22e3608e2f50b83be825f4df` | 最后一项修复完成时的文件树为 `6b6e5cec3254f86a71238a1db571f2d01f8801ce` |
| 实验归档 | `8ba0952eb1737f4f84326287ef6778465b7ca7c2` | 保留游戏、测试和七个复验脚本，清除本机路径与临时记录，更新说明和忽略规则。归档提交的哈希因此变化 |

全量回归在仓库根目录执行 `npm ci`、`npm test`、`npm run build`。本次验证通过 229 项测试。详细步骤见[物理、人机与性能复验报告](bench/REPORT.md)，包括固定种子、薄切对照、不同帧率下的开球、八球和九球残局、CPU 采样及浏览器操作。浏览器验收需要本机 Chrome 和单独安装的 Playwright Core。

## 安装与离线

`npm run build` 会在 `dist/` 生成可安装的网页版。发布时通过 HTTPS 原样提供整个目录，也可以放在站点的子目录。本机可用 `npm run preview` 验收。在支持安装的浏览器里，可以通过「安装」或浏览器菜单把游戏添加到主屏幕或应用列表。[浏览器安装要求](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)

首次联网打开后，在「菜单 → 玩法」底部看到「离线游玩已就绪」，就能断网重开。台球贴图、练习、本地双人、人机和单杆回放都能在本机运行。完整新版下载并通过校验后，会在可保存对局时显示「更新」。点更新会保存球局并重新打开。其他已打开的窗口可以继续原来的对局。

## 双人联机

```bash
npm run build
npm run rooms
```

打开终端显示的联机地址，在顶部选择八球或九球，再点「菜单 → 联机房间」创建。另一位玩家可在同一服务地址输入六位房间号，或直接使用邀请链接。球台参数跟随房主的创建设置，球位、进袋和球权由服务端统一结算。每位玩家单独保留本次联机的常用力度，开球另设。刷新页面或短暂断线后可回到原座。退出房间后会恢复原来的本地对局。

房间保存在运行中的单进程服务里，空置一小时会过期，服务重启后需创建新房间。局域网测试可用 `LUODAI_HOST=0.0.0.0 npm run rooms`，球友使用房主机器的局域网地址。公开访问时可把网页和 `/api/rooms` 通过同一个 HTTPS 站点提供，反向代理需允许状态同步请求等待 10 秒。端口可用 `LUODAI_PORT` 设置，默认 4186。

## 操作

- 顶部显示双方胜局，金色头像标出当前球权。点左上角的对局名称，可以一起选玩法、对手和电脑难度。单独改难度会保留球位。开球后切换玩法、对手或重新摆球，会先询问是否清除本局进度。
- 桌面端左键点台面瞄准，滚轮向上加力、向下减力，右键按当前力度出杆。移动鼠标经过球台会保持瞄准方向。桌面右侧和手机竖屏下方显示本杆目标、击点、仰角、微调尺和力度。
- 九球列出剩余球，金圈标出必须先碰的球。八球列出本回合的合法目标。对局使用增强辅助时，点合法球号会对准球心。挡球仍然会影响首碰，出杆前可左右拖动刻度尺微调。悬停在可选球号上可查看俯视方位及与白球的距离。
- 选择「人机对战」后，你使用玩家 1。也可在「菜单」里把电脑难度设为「练习」「标准」或「高手」。电脑会自动摆放自由球、瞄准并出杆。
- 两种玩法都可以点「摆白球」。在俯视球台的高亮区域点击摆球，白球球心可以放在开球线上或线后。摆好后自动回到原视角。
- 第一人称下，点击台面可快速转向，左右拖动可瞄准，上下拖动可调整眼位。「抬头观察」可切换站高和俯身姿势。出杆完成后会抬高眼位跟看球路。
- 第一人称下点「绕台观察」或按 V，站到台边看球。左右拖动或按左右方向键可沿四边走，上下拖动或按上下方向键可调整视线，点球台可转头看过去。点「低身看球」或按 C 沿库边低身观察。点「回到瞄准」或按 Esc 回到球杆。回放也能用这些视角。
- 鼠标短拖或按住 Shift 滚动滚轮可微调方向，长拖可快速转向。按住 Shift 拖动、画面上的箭头和 Shift 加左右方向键也可微调。T 切换俯视与第一人称，F 切换沉浸，R 打开或退出单杆回放，Esc 取消当前操作。
- 「辅助线」有增强、经典和关闭三档。增强档按当前力度、击点、架杆和球台手感预演这一杆。青色虚线和空心圆标出母球走位和停点，橙色虚线从目标球第一次碰库的位置延伸到下一次碰撞、进袋或停稳。母球预计落袋时，台面提示会标出风险。经典档显示原有的瞄准线。
- 球台下方会提示预计首碰、力度不足和犯规风险。增强辅助的俯视镜头在球静止时将球号朝上，滚动和回放保留实际旋转。目标球的辅助线按当前力度和击点估计切球偏转，指向袋口时变绿。打贴库球时，辅助线也会考虑先擦库再碰球，以及目标球碰到角袋袋角后能否落袋。
- 点或拖白球上的击点。上、下是高杆和低杆，左、右是左塞和右塞，斜向可以组合。加塞会改变碰库后的走向，击点盘可以一键归中。
- 展开「架杆」可调仰角。自动档会在贴库时抬杆。较大的仰角可以打跳球，小角度加塞可以打出弧线。开启辅助线时，抬杆后的轨迹会随力度和击点变化。
- 短按击球按钮或空格使用滑杆设定的力度。按住不动会逐渐加力，松开出杆。要手动出杆，按住击球按钮向下拉，再向上推。推杆速度越快，出球越快。进入手动拉杆后，中途松手或按 Esc 可取消。
- 获得自由球时，点击球台摆放白球。第一人称会临时用俯视辅助摆球，摆好后回到第一人称。
- 右上角的「菜单」里可以看玩法、开关音效或重新摆球。

### 练习、回放和续局

- 点顶部「练习室」进入七项专项练习。走位和翻袋项目默认俯视。每杆停稳后查看首碰、进袋和母球走距。定杆与低杆还会显示白球距圈心的距离。「重打上一杆」恢复刚才的球位、瞄准、力度、击点和架杆，连续走位也可以从中间那一杆重试。「重开本项」从头开始，开球项目还可以换一副球堆。达成记录保存在当前浏览器。
- 「自由摆球」可以放母球和 1–15 号目标球。球盘上绿点标出已在台上的球。选好球再点台面摆放，或直接拖动已有的球。球台获得键盘焦点时，可用方向键移动摆球位置、回车放下。至少摆好一颗目标球后点「开始试打」。可以反复重打同一杆，也可以点「编辑球形」继续摆球。当前浏览器会记住最近编辑的球形。
- 每次击球停稳后，可用「单杆回放」以 0.25×、0.5× 或原速查看实际轨迹。进度条支持拖动，时间点按钮可直达出杆、第一次碰球、首次碰库或落袋。回放显示实际白球击点、出速、走距和最高离台高度。手动击球还会显示由屏幕拖动换算的推杆速度。人机对局可在你和电脑最近各自的一杆之间切换。
- 练习和回放期间保留原对局。浏览器保存球位、球权、比分和球台手感。同一窗口刷新会恢复该窗口的球局，新窗口会恢复设备上最近主动玩的对局。已触发的击球会从出杆前重新播放并结算。回放记录保留在当前页面会话中。

## 球台

- **独牙 I**　内沿 2540 × 1260 mm，外框 2820 × 1550 mm。俯视使用正投影，所有部件按同一比例呈现。六个袋口的库边沿圆弧收进袋喉，台呢沿石板边缘向下包覆，编织球网藏在袋口下方。竹木扶手、镶标和绿色台呢依据实桌照片建模。角袋 85 mm、中袋 90 mm 是两侧胶边最窄处的默认净宽参考值。[独牙官方参数与近照](https://www.duyabilliards.com/DuyaI.html) [实桌与袋口实拍](https://www.billiards-days.com/20250618-2/)

展开「菜单 → 球台设置」，进入「袋口校准」可输入实测的角袋和中袋宽度。袋角、石板切边和皮袋内沿由同一套尺寸绘制和计算。球越过石板边后受重力下落，碰到袋角或内衬还会改变方向。回放显示球实际下落或弹回的过程。石板深度和皮袋回弹采用参考值，需用对应实桌的视频校准。[袋口角度与速度实验](https://drdavepoolinfo.com/faq/pocket/size-and-center/)

### 球台手感校准

「球台设置」里的「球台手感校准」用实战解算器运行三项测量。输入实桌数据后，可以叠看当前和试算曲线，播放、拖动时间或导出两者各自的 CSV。应用后会按桌型保存在本机，并在重开球局时用于击球、辅助线和人机。

- **滚停距离**。从录像选取白球已经纯滚的一刻，输入当时速度及随后滚到静止的距离。曲线以 0.55 m/s 为基准展示。
- **回库速度比**。让无塞的白球垂直滚向库边，入库速度约 1.2 m/s。用碰撞前后的紧邻帧测量，回库速度除以入库速度。
- **首次弹起**。把球底抬到台呢上方 20 cm 后松手，记录第一次回弹的球底高度。

可用公开实验做一次对照。Mathavan 等人在斯诺克台上测得纯滚减速度约 0.125 m/s²，正碰库的速度比线性拟合为 81.8%。在面板以 0.55 m/s 输入 121.0 cm 和 81.8%，即可查看这组参考量级的试算。[高速摄影实验](https://doi.org/10.1119/1.3157159)

## 对局规则

- **中式八球**　开球后球组开放。第一颗合法进袋的目标球决定球组。清完本组后，将 8 号球合法打进任意球袋即可获胜。开球打进 8 号球时重摆该球。
- **中式九球**　每杆先碰桌面上编号最小的目标球。合法进 9 即胜，包括组合球和开球。犯规进 9 时重摆该球。
- **通用**　开球须进球或至少四颗目标球碰库。其余杆合法触球后须进球或碰库。一方犯规时，对手获得自由球，可在整张台面摆放白球。两种模式分别按胜局计分。
- **跳球**　任何球飞出台面都判犯规。九球飞出台面时重摆 9 号球。八球开球飞出黑八时重摆，之后飞出黑八判负。八球用低于白球中心的击点越过挡球会判犯规。[WPA 中式八球规则](https://www.wpapool.com/wp-content/uploads/2025/07/2025.07.19-Rules-of-Heyball.pdf) [WPA 通用台球规则](https://www.wpapool.com/wp-content/uploads/2026/01/2026.01.02-WPA-Rules.pdf)

## 模拟与画面

- 每局重新洗球，顶点球和中心球各就各位。球堆逐排靠紧，有些球几乎相贴，有些留着细微缝隙。相同球堆和出杆可以重现同一结果。开球后可在回合提示和单杆回放中看到过线数。每颗目标球的球心首次越过开球线计一次。
- 物理解算包括滑动、滚动、高低杆、加塞、扎杆弧线和跳球。抬杆会改变出球速度和旋转，离台的白球按重力运动，落台后受台呢摩擦，碰撞依据球心的三维距离。球面转动随物理步进更新。进袋、落台、碰库、球间碰撞和出杆有各自的立体声音效。物理参数需要和实桌进一步校准。[球与台呢的物理模型](https://ekiefl.github.io/2020/04/24/pooltool-theory/#section-i-ball-cloth-interactions) [球间摩擦的实验研究](https://link.springer.com/article/10.1007/s12283-014-0158-y) [带仰角出杆的高速摄影研究](https://www.jstage.jst.go.jp/article/jmmp/3/7/3_7_978/_article)
- 手动出杆以杆头到达球面的时刻为击球点，偏心击球会将较多能量转给旋转。第一人称眼位随拉杆稍微后移和压低，瞄点保持固定。[球杆与白球碰撞模型](https://drdavepoolinfo.com/technical_proofs/new/TP_A-30.pdf)
- 杆头击球、两球相撞和球堆连撞采用 KVV Audio 的实桌录音与原创音效混音。游戏按白球出速或碰撞强度选取片段，并随镜头调整声音的方位与远近。碰库声较闷，落袋后还有袋箱里的第二声。录音随游戏离线保存。[录音来源与许可](public/third-party-notices.txt)
- 电脑开球会在线后选位、瞄准头球。中八和中九的标准、高手档都会比较进攻与防守，试算瞄厚、瞄薄和力度偏差后，白球能否留下下一杆，以及失手会给对方什么机会。标准档最多前看三杆，高手档最多五杆。实际出杆有小幅偏差，高手更稳定。每杆停稳后，电脑按白球和目标球的实际位置决定下一杆。
- `src/assets/` 中的台呢、木纹、袋口牛皮和白蜡木球杆使用内置 ImageGen 制作的原创颜色图。扶手用着色后的木纹表现深色竹板。游戏另外计算细织纹、皮纹和木纹的表面凹凸与粗糙度。袋口的贴图按弧长铺开，球面高光由房间双排桌灯的位置和尺寸计算。材质外观参考精纺台呢、圆弧合金包角和高光树脂球。[精纺台呢](https://www.simoniscloth.com/characteristics-of-our-cloth/) [合金包角](https://www.duyabilliards.com/DuyaI.html) [树脂球表面](https://aramith.com/general-specifications/)

<details>
<summary>牛皮袋口与白蜡木的原始 ImageGen 提示词</summary>

**袋口牛皮**

> Create one seamless square PBR base-color texture swatch for the black-brown full-grain cowhide lining of an original premium 3D billiard table pocket. This is a texture asset, not a photograph of a pool table. Perfectly flat orthographic macro scan, camera straight down at a flat continuous piece of real firm dyed cowhide, the entire square filled edge to edge, repeat seamlessly on all four edges. The square covers about 50 mm of actual leather. Small fine natural leather grain and irregular shallow pores, very subtle compression striations, pores and grain softly varied across the surface. Deep neutral charcoal with a faint warm chestnut undertone, keep midtone detail readable and tightly controlled. Diffuse albedo only with large flat cross-polarized neutral light; avoid directional illumination, shadows, highlights, and dark vignette. No seams, stitching, scuffs, writing, objects, frame, folds, creases, logos, watermark, uniform grid, or large pebbles. Photorealistic material scan, 1:1 aspect ratio, suitable for a physically based rendering engine.

**白蜡木杆身**

> Create a seamless square base-color texture for a light natural ash billiards cue shaft in an original photorealistic 3D game. One flat macro scan of a pale straight-grained ash wood surface, edge to edge, 1:1 aspect ratio. The shaft grain flows exactly vertically top to bottom across the square, with tiny parallel straight elongated ash fibers, subtle narrow tan pore streaks in a light honey-beige field, a little darker natural fine texture with restrained contrast appropriate for a clean sanded premium cue. No knots, big grain arches, flamed or burl patterns, plank boundaries, joint lines, pictured cue, cylindrical lighting, shadows, shine, vignette, text or watermark. Perfectly orthographic, diffuse cross-polarized albedo only. Repeat edge-to-edge seamlessly on all sides.

</details>

## 验证

```bash
npm test
npm run build
```

使用 `npm run preview` 可预览 `dist/` 中的生产包。贴图随包交付，音效和人机计算在浏览器中运行。

### 界面回归

目标球、首碰反馈和出杆状态由 `src/table-hud.js` 从球局计算，玩法和对手的选择由 `src/match-setup.js` 管理。球盘和球台共用 `src/ball-view.js` 的球色。布局、出杆控件、面板和屏幕适配分别见 `style.css`、`controls.css`、`panels.css`、`responsive.css`。

浏览器验收时可按按钮名、滑杆名和选中状态定位操作。通过 `#layout[data-state]` 区分瞄准、摆球、击球、观球和回放，用 `#stage-caption` 读回合，`#aim-status` 读实际预演的首碰。以下路径可以重复检查。

1. 在 1280 × 720、390 × 844 和 844 × 390 下检查球台、六个袋口、力度和出杆键。切换视角，调整击点，再归中。
2. 在增强档点合法球号，确认只改变方向。切换到经典和关闭档，检查球号变为只读。开球后尝试重新摆球，点「继续本局」核对球权和球位。
3. 进入「一库翻袋」，载入示范并击球。停稳后在回放中选「首次碰库」，退出并重打。再进入自由摆球放球、试打，最后返回原对局。
4. 用 `npm run rooms` 打开两个窗口。房主以最低力度开球，球友获得自由球。验证两端只有一方能摆球，球友的力度独立，退出后本地球局恢复。
