<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import { getAlgorithm } from '@/config/algorithms'
import { imageToImageData, loadImage, toGrayscale } from '@/lib/image'
import {
  augmentGray,
  cropGray,
  detBoxIoU,
  detectFacesMultiScale,
  generateHaarPool,
  integralImage,
  normalizeGray,
  seededRandom,
  trainAdaBoost,
  type DetBox,
  type HaarFeature,
  type RoundInfo,
  type Stump,
} from '@/lib/objectDetection'
import { createYoloSession, runYolo, type YoloBox, type YoloSession } from '@/lib/yolo'

const meta = getAlgorithm('object-detection')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

type SubTab = 'iou' | 'vj' | 'yolo-p' | 'yolo-i'
const subTab = ref<SubTab>('iou')

function ctxOf(cv: HTMLCanvasElement): CanvasRenderingContext2D {
  return cv.getContext('2d', { willReadFrequently: true })!
}

function srcSize(src: HTMLImageElement | HTMLCanvasElement): [number, number] {
  return 'naturalWidth' in src ? [src.naturalWidth, src.naturalHeight] : [src.width, src.height]
}

// ==================== 共享摄像头 ====================
let camStream: MediaStream | null = null
const camError = ref('')
const camVideo = document.createElement('video')
camVideo.muted = true
camVideo.playsInline = true
camVideo.autoplay = true

async function startCam(): Promise<boolean> {
  stopCam()
  camError.value = ''
  if (!navigator.mediaDevices?.getUserMedia) {
    camError.value = '当前环境不支持摄像头（需要 HTTPS 或 localhost 访问）'
    return false
  }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    })
  } catch {
    camError.value = '无法打开摄像头：请在浏览器弹窗中允许摄像头权限'
    return false
  }
  camVideo.srcObject = camStream
  try {
    await camVideo.play()
  } catch {
    /* 忽略自动播放异常 */
  }
  return true
}

function stopCam() {
  camStream?.getTracks().forEach((t) => t.stop())
  camStream = null
  camVideo.srcObject = null
}

/** 切换子算法：demo 区块 v-if 渲染，切换后 canvas 重建需重绘；并停掉所有摄像头 */
async function switchSubTab(t: SubTab) {
  subTab.value = t
  stopVjCam()
  stopYoloCam()
  await nextTick()
  if (t === 'iou') {
    drawIou()
    drawNms()
  } else if (t === 'vj') {
    drawHaarTypes()
    drawVjCurve()
    drawVjFeature()
    drawVjMontages()
  }
}

async function onDemoMounted() {
  await nextTick()
  await switchSubTab(subTab.value)
}

// ==================== Tab 1：IoU / NMS ====================

const iouCv = ref<HTMLCanvasElement | null>(null)
// 固定框 A（蓝），可调框 B（橙）
const iouAx = 45
const iouAy = 45
const iouAw = 130
const iouAh = 95
const iouBx = ref(135)
const iouBy = ref(80)
const iouBw = ref(120)
const iouBh = ref(100)

const iouInfo = computed(() => {
  const a = { x: iouAx, y: iouAy, w: iouAw, h: iouAh }
  const b = { x: iouBx.value, y: iouBy.value, w: iouBw.value, h: iouBh.value }
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = ix * iy
  const areaA = a.w * a.h
  const areaB = b.w * b.h
  const union = areaA + areaB - inter
  return { inter, union, areaA, areaB, iou: inter / union, ix, iy }
})

function drawIou() {
  const cv = iouCv.value
  if (!cv) return
  cv.width = 380
  cv.height = 250
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 380, 250)
  // 坐标网格
  ctx.strokeStyle = '#f0efee'
  ctx.lineWidth = 1
  for (let x = 0; x <= 380; x += 25) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, 250)
    ctx.stroke()
  }
  for (let y = 0; y <= 250; y += 25) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(380, y)
    ctx.stroke()
  }
  const info = iouInfo.value
  // 交集（红，填充）
  if (info.ix > 0 && info.iy > 0) {
    const ix = Math.max(iouAx, iouBx.value)
    const iy = Math.max(iouAy, iouBy.value)
    ctx.fillStyle = 'rgba(220,38,38,0.25)'
    ctx.fillRect(ix, iy, info.ix, info.iy)
  }
  // 框 A
  ctx.strokeStyle = '#2563eb'
  ctx.lineWidth = 2.5
  ctx.strokeRect(iouAx, iouAy, iouAw, iouAh)
  ctx.fillStyle = '#2563eb'
  ctx.font = 'bold 12px sans-serif'
  ctx.fillText('A', iouAx + 4, iouAy + 16)
  // 框 B
  ctx.strokeStyle = '#ea580c'
  ctx.lineWidth = 2.5
  ctx.strokeRect(iouBx.value, iouBy.value, iouBw.value, iouBh.value)
  ctx.fillStyle = '#ea580c'
  ctx.fillText('B', iouBx.value + 4, iouBy.value + 16)
  // 交集标签
  if (info.ix > 0 && info.iy > 0) {
    const ix = Math.max(iouAx, iouBx.value)
    const iy = Math.max(iouAy, iouBy.value)
    ctx.fillStyle = '#dc2626'
    ctx.fillText('A∩B', ix + 4, iy + 16)
  }
}

watch([iouBx, iouBy, iouBw, iouBh], drawIou)

// ---- NMS 过程演示 ----
const nmsCv = ref<HTMLCanvasElement | null>(null)
const nmsThr = ref(0.5)
const nmsStepIdx = ref(0)
const nmsLog = ref<string[]>([])
const nmsKeptIdx = ref<number[]>([])
const nmsSuppIdx = ref<number[]>([])
const nmsAutoOn = ref(false)
let nmsTimer: number | null = null

const nmsDemoBoxes = [
  { x: 25, y: 35, w: 150, h: 120, score: 0.92 },
  { x: 48, y: 52, w: 140, h: 110, score: 0.85 },
  { x: 40, y: 62, w: 120, h: 92, score: 0.61 },
  { x: 205, y: 105, w: 115, h: 85, score: 0.73 },
  { x: 218, y: 118, w: 95, h: 72, score: 0.55 },
]

const nmsSorted = nmsDemoBoxes.map((_, i) => i).sort((a, b) => nmsDemoBoxes[b].score - nmsDemoBoxes[a].score)

function drawNms() {
  const cv = nmsCv.value
  if (!cv) return
  cv.width = 380
  cv.height = 250
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 380, 250)
  const curIdx = nmsStepIdx.value < nmsDemoBoxes.length ? nmsSorted[nmsStepIdx.value] : -1
  nmsDemoBoxes.forEach((b, i) => {
    let color = '#a8a29e'
    let lw = 1.5
    if (nmsKeptIdx.value.includes(i)) {
      color = '#16a34a'
      lw = 3
    } else if (nmsSuppIdx.value.includes(i)) {
      color = '#dc2626'
      lw = 2
    } else if (i === curIdx) {
      color = '#f59e0b'
      lw = 2.5
    }
    ctx.strokeStyle = color
    ctx.lineWidth = lw
    ctx.strokeRect(b.x, b.y, b.w, b.h)
    ctx.fillStyle = color
    ctx.font = 'bold 12px sans-serif'
    ctx.fillText(b.score.toFixed(2), b.x + 4, b.y + 16)
  })
  // 图例
  const legend: [string, string][] = [
    ['#f59e0b', '当前候选'],
    ['#16a34a', '保留'],
    ['#dc2626', '抑制'],
    ['#a8a29e', '待处理'],
  ]
  legend.forEach(([c, t], i) => {
    ctx.fillStyle = c
    ctx.fillRect(12 + i * 88, 232, 12, 12)
    ctx.fillStyle = '#57534e'
    ctx.font = '11px sans-serif'
    ctx.fillText(t, 28 + i * 88, 242)
  })
}

function resetNms() {
  stopNmsAuto()
  nmsStepIdx.value = 0
  nmsKeptIdx.value = []
  nmsSuppIdx.value = []
  nmsLog.value = []
  drawNms()
}

watch(nmsThr, resetNms)

/** 执行一步 NMS，返回是否还有下一步 */
function stepNms(): boolean {
  if (nmsStepIdx.value >= nmsDemoBoxes.length) return false
  const idx = nmsSorted[nmsStepIdx.value]
  const b = nmsDemoBoxes[idx]
  let suppressed = false
  let iouVal = 0
  for (const k of nmsKeptIdx.value) {
    const v = detBoxIoU(b, nmsDemoBoxes[k])
    if (v > nmsThr.value) {
      suppressed = true
      iouVal = v
      break
    }
  }
  const rank = nmsStepIdx.value + 1
  if (suppressed) {
    nmsSuppIdx.value = [...nmsSuppIdx.value, idx]
    nmsLog.value = [
      ...nmsLog.value,
      `第${rank}名 得分 ${b.score.toFixed(2)}：与已保留框 IoU=${iouVal.toFixed(2)} > ${nmsThr.value} → 抑制`,
    ]
  } else {
    nmsKeptIdx.value = [...nmsKeptIdx.value, idx]
    nmsLog.value = [...nmsLog.value, `第${rank}名 得分 ${b.score.toFixed(2)}：最高分未被覆盖 → 保留`]
  }
  nmsStepIdx.value = rank
  drawNms()
  return rank < nmsDemoBoxes.length
}

function stopNmsAuto() {
  nmsAutoOn.value = false
  if (nmsTimer !== null) {
    window.clearInterval(nmsTimer)
    nmsTimer = null
  }
}

function toggleNmsAuto() {
  if (nmsAutoOn.value) {
    stopNmsAuto()
    return
  }
  nmsAutoOn.value = true
  nmsTimer = window.setInterval(() => {
    if (!stepNms()) stopNmsAuto()
  }, 900)
}

// ==================== Tab 2：Viola-Jones ====================

const vjHaarCv = ref<HTMLCanvasElement | null>(null)
const vjFeatCv = ref<HTMLCanvasElement | null>(null)
const vjCurveCv = ref<HTMLCanvasElement | null>(null)
const vjPosCv = ref<HTMLCanvasElement | null>(null)
const vjNegCv = ref<HTMLCanvasElement | null>(null)
const vjTestCv = ref<HTMLCanvasElement | null>(null)
const vjCamCv = ref<HTMLCanvasElement | null>(null)

const HAAR_TYPE_NAMES = ['两矩形·水平', '两矩形·垂直', '三矩形·水平', '三矩形·垂直', '四矩形·对角']

/** 画 Haar 特征（白=+ 黑=−），x/y/w/h 为画布坐标 */
function drawHaar(ctx: CanvasRenderingContext2D, type: number, x: number, y: number, w: number, h: number) {
  const fillR = (fx: number, fy: number, fw: number, fh: number, color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(fx, fy, fw, fh)
    ctx.strokeStyle = '#78716c'
    ctx.lineWidth = 1
    ctx.strokeRect(fx, fy, fw, fh)
  }
  const white = '#fafaf9'
  const black = '#292524'
  switch (type) {
    case 0:
      fillR(x, y, w / 2, h, white)
      fillR(x + w / 2, y, w / 2, h, black)
      break
    case 1:
      fillR(x, y, w, h / 2, white)
      fillR(x, y + h / 2, w, h / 2, black)
      break
    case 2:
      fillR(x, y, w / 3, h, white)
      fillR(x + w / 3, y, w / 3, h, black)
      fillR(x + (2 * w) / 3, y, w / 3, h, white)
      break
    case 3:
      fillR(x, y, w, h / 3, white)
      fillR(x, y + h / 3, w, h / 3, black)
      fillR(x, y + (2 * h) / 3, w, h / 3, white)
      break
    default:
      fillR(x, y, w / 2, h / 2, white)
      fillR(x + w / 2, y, w / 2, h / 2, black)
      fillR(x, y + h / 2, w / 2, h / 2, black)
      fillR(x + w / 2, y + h / 2, w / 2, h / 2, white)
      break
  }
}

function drawHaarTypes() {
  const cv = vjHaarCv.value
  if (!cv) return
  const cell = 118
  const size = 60
  cv.width = cell * 5
  cv.height = cell
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, cv.width, cv.height)
  for (let t = 0; t < 5; t++) {
    const ox = t * cell + (cell - size) / 2
    const oy = (cell - size) / 2 - 6
    ctx.strokeStyle = '#e7e5e4'
    ctx.strokeRect(ox - 2, oy - 2, size + 4, size + 4)
    drawHaar(ctx, t, ox, oy, size, size)
    ctx.fillStyle = '#57534e'
    ctx.font = '12px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(HAAR_TYPE_NAMES[t], t * cell + cell / 2, oy + size + 20)
  }
}

// ---- 训练状态 ----
const vjPhase = ref<'idle' | 'prep' | 'train' | 'done'>('idle')
const vjStatusText = ref('')
const vjLastError = ref('')
const vjRounds = ref<RoundInfo[]>([])
const vjTrainMs = ref(0)
const vjStatText = ref('')
const vjThr = ref(0.25)
let vjStumps: Stump[] | null = null
let vjPool: HaarFeature[] = []
let vjPosPatches: Uint8ClampedArray[] = []
let vjNegPatches: Uint8ClampedArray[] = []

function drawVjCurve() {
  const cv = vjCurveCv.value
  if (!cv) return
  cv.width = 620
  cv.height = 210
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 620, 210)
  const rs = vjRounds.value
  // 坐标区
  const L = 44
  const T = 18
  const W = 620 - L - 14
  const H = 210 - T - 26
  ctx.strokeStyle = '#e7e5e4'
  ctx.lineWidth = 1
  for (let gy = 0; gy <= 4; gy++) {
    const y = T + (gy * H) / 4
    ctx.beginPath()
    ctx.moveTo(L, y)
    ctx.lineTo(L + W, y)
    ctx.stroke()
    ctx.fillStyle = '#a8a29e'
    ctx.font = '10px sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText((1 - gy / 4).toFixed(2), L - 6, y + 3)
  }
  ctx.textAlign = 'left'
  ctx.fillStyle = '#a8a29e'
  ctx.fillText('0', L - 6, T + H + 12)
  ctx.fillText('轮次', L + W / 2, 210 - 4)
  if (rs.length < 2) {
    ctx.fillStyle = '#a8a29e'
    ctx.font = '13px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('点击「开始训练」后这里实时绘制每轮加权误差与训练准确率', L + W / 2, T + H / 2)
    return
  }
  const maxErr = Math.max(rs[0].error, 1e-6)
  const px = (i: number) => L + (i / (rs.length - 1)) * W
  // 误差曲线（红）
  ctx.strokeStyle = '#dc2626'
  ctx.lineWidth = 2
  ctx.beginPath()
  rs.forEach((r, i) => {
    const y = T + (1 - Math.min(r.error / maxErr, 1)) * H
    if (i === 0) ctx.moveTo(px(i), y)
    else ctx.lineTo(px(i), y)
  })
  ctx.stroke()
  // 准确率曲线（绿）
  ctx.strokeStyle = '#16a34a'
  ctx.lineWidth = 2
  ctx.beginPath()
  rs.forEach((r, i) => {
    const y = T + (1 - r.acc) * H
    if (i === 0) ctx.moveTo(px(i), y)
    else ctx.lineTo(px(i), y)
  })
  ctx.stroke()
  // 图例
  ctx.fillStyle = '#dc2626'
  ctx.fillRect(L + 8, T + 6, 14, 3)
  ctx.fillStyle = '#57534e'
  ctx.font = '11px sans-serif'
  ctx.fillText('加权误差（左轴）', L + 26, T + 10)
  ctx.fillStyle = '#16a34a'
  ctx.fillRect(L + 148, T + 6, 14, 3)
  ctx.fillStyle = '#57534e'
  ctx.fillText('训练准确率（右轴 0~1）', L + 166, T + 10)
}

function drawVjFeature() {
  const cv = vjFeatCv.value
  if (!cv) return
  const px = 10
  cv.width = 24 * px
  cv.height = 24 * px
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, cv.width, cv.height)
  // 24×24 网格线
  ctx.strokeStyle = '#f0efee'
  ctx.lineWidth = 1
  for (let i = 0; i <= 24; i++) {
    ctx.beginPath()
    ctx.moveTo(i * px, 0)
    ctx.lineTo(i * px, cv.height)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, i * px)
    ctx.lineTo(cv.width, i * px)
    ctx.stroke()
  }
  const last = vjRounds.value[vjRounds.value.length - 1]
  if (last && vjPool[last.featureIdx]) {
    const f = vjPool[last.featureIdx]
    drawHaar(ctx, f.type, f.x * px, f.y * px, f.w * px, f.h * px)
  }
}

function drawVjMontages() {
  const pos = vjPosCv.value
  if (pos && vjPosPatches.length) {
    drawPatchGrid(pos, vjPosPatches.slice(0, 40), 8)
  }
  const neg = vjNegCv.value
  if (neg && vjNegPatches.length) {
    drawPatchGrid(neg, vjNegPatches.slice(0, 40), 8)
  }
}

function drawPatchGrid(cv: HTMLCanvasElement, patches: Uint8ClampedArray[], cols: number) {
  const cell = 96
  const rows = Math.ceil(patches.length / cols)
  cv.width = cols * cell
  cv.height = rows * cell
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, cv.width, cv.height)
  ctx.imageSmoothingEnabled = false
  const tmp = document.createElement('canvas')
  tmp.width = 24
  tmp.height = 24
  const tctx = tmp.getContext('2d')!
  // 补丁是 24×24 单通道灰度（长度 576），ImageData 需要 RGBA（长度 2304），需先扩展
  const rgba = new Uint8ClampedArray(24 * 24 * 4)
  patches.forEach((p, i) => {
    for (let j = 0; j < 24 * 24; j++) {
      const v = p[j]
      rgba[j * 4] = v
      rgba[j * 4 + 1] = v
      rgba[j * 4 + 2] = v
      rgba[j * 4 + 3] = 255
    }
    tctx.putImageData(new ImageData(rgba, 24, 24), 0, 0)
    ctx.drawImage(tmp, (i % cols) * cell, Math.floor(i / cols) * cell, cell, cell)
  })
}

/** toGrayscale 返回 RGBA ImageData（R=G=B=灰度），算法库需要真正的单通道数组，这里做提取 */
function grayToChannel(im: ImageData): Uint8ClampedArray {
  const n = im.width * im.height
  const out = new Uint8ClampedArray(n)
  const d = im.data
  for (let i = 0; i < n; i++) out[i] = d[i * 4]
  return out
}

/** 在指定区域内随机抠 24×24 块（rnd 为可复现随机数） */
function buildNegativePatches(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  count: number,
  out: Uint8ClampedArray[],
  rnd: () => number,
  x0 = 0,
  y0 = 0,
  rw = w,
  rh = h,
) {
  const maxSize = Math.min(77, rw - 2, rh - 2)
  for (let i = 0; i < count; i++) {
    const size = 18 + Math.floor(rnd() * Math.max(maxSize - 18, 1))
    const x = x0 + Math.floor(rnd() * (rw - size))
    const y = y0 + Math.floor(rnd() * (rh - size))
    out.push(normalizeGray(cropGray(gray, w, h, x, y, size, 24)))
  }
}

async function startVjTraining() {
  if (vjPhase.value === 'prep' || vjPhase.value === 'train') return
  vjPhase.value = 'prep'
  vjRounds.value = []
  vjPosPatches = []
  vjNegPatches = []
  vjStumps = null
  vjLastError.value = ''
  drawVjCurve()
  const t0 = performance.now()
  try {
    // 1) 正样本：lfw_grid 20 张人脸 × 8 增强 = 160
    vjStatusText.value = '1/3 加载 LFW 人脸网格，裁剪 20 张人脸正样本…'
    await new Promise((r) => setTimeout(r, 30))
    const gridImg = await loadImage(BASE + 'lfw_grid.png')
    const gridGray = toGrayscale(imageToImageData(gridImg))
    const gridCh = grayToChannel(gridGray)
    const gw = gridGray.width
    const xs = [0, 146, 292, 438, 584]
    const ys = [0, 145, 165, 334, 354, 503, 543, 692]
    const basePatches: Uint8ClampedArray[] = []
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 5; c++) {
        basePatches.push(cropGray(gridCh, gw, gridGray.height, xs[c], ys[2 * r], 146, 24))
      }
    }
    for (const p of basePatches) {
      for (let m = 0; m < 8; m++) {
        vjPosPatches.push(normalizeGray(augmentGray(p, 24, m)))
      }
    }
    // 2) 负样本：4 张场景图随机裁剪 640 张 + 网格图标签条 160 张（抑制文字误检）
    // 专用 PNG 副本（预缩放/预解码）：保证各浏览器环境训练数据完全一致
    vjStatusText.value = '2/3 准备负样本（场景随机裁剪 + 网格图文字标签条）…'
    await new Promise((r) => setTimeout(r, 30))
    const negFiles = ['vj_airport.png', 'vj_truck.png', 'vj_dog.png', 'vj_bear.png']
    const rnd = seededRandom(2024)
    for (const f of negFiles) {
      const img = await loadImage(BASE + f)
      const gray = toGrayscale(imageToImageData(img))
      buildNegativePatches(grayToChannel(gray), gray.width, gray.height, 160, vjNegPatches, rnd)
    }
    // 网格图自身的标签条（姓名文字/缝隙），是样例图检测时最容易误检的区域
    const strips: [number, number][] = [
      [145, 165],
      [334, 354],
      [503, 543],
      [692, 715],
    ]
    for (const [sy, ey] of strips) {
      buildNegativePatches(gridCh, gw, gridGray.height, 40, vjNegPatches, rnd, 0, sy, gw, ey - sy)
    }
    // 3) 训练
    vjStatusText.value = '3/3 AdaBoost 训练中（特征池 400 个 Haar 特征，30 轮）…'
    await new Promise((r) => setTimeout(r, 30))
    const posW = 1 / (2 * vjPosPatches.length)
    const negW = 1 / (2 * vjNegPatches.length)
    const samples = [
      ...vjPosPatches.map((p) => ({ integral: integralImage(p, 24, 24), label: 1, weight: posW })),
      ...vjNegPatches.map((p) => ({ integral: integralImage(p, 24, 24), label: 0, weight: negW })),
    ]
    vjPool = generateHaarPool(24, 400, 42)
    vjPhase.value = 'train'
    const res = await trainAdaBoost(samples, vjPool, 24, 30, (info) => {
      vjRounds.value = [...vjRounds.value, info]
      drawVjCurve()
      drawVjFeature()
    }, 90)
    vjStumps = res.stumps
    vjTrainMs.value = Math.round(performance.now() - t0)
    vjPhase.value = 'done'
    vjStatText.value = `正样本 ${vjPosPatches.length} 张 · 负样本 ${vjNegPatches.length} 张 · 训练耗时 ${vjTrainMs.value} ms · 最终训练准确率 ${(res.finalAcc * 100).toFixed(1)}%`
    // 等 v-if 的样本区 canvas 挂载后再绘制正/负样本拼图
    await nextTick()
    drawVjMontages()
  } catch (e) {
    vjPhase.value = 'idle'
    vjLastError.value = '训练失败：' + String(e)
  }
}

// ---- VJ 样例图检测 ----
const vjTestBusy = ref(false)
const vjTestInfo = ref<{ found: number; total: number; rejRate: number; ms: number } | null>(null)

async function runVjTest() {
  if (!vjStumps || vjTestBusy.value) return
  const stumps = vjStumps
  vjTestBusy.value = true
  await nextTick()
  try {
    const img = await loadImage(BASE + 'lfw_grid.png')
    const gray = toGrayscale(imageToImageData(img))
    // 逐窗口 z-score 归一化在检测内部完成（与训练补丁一致），直接传单通道灰度
    const t0 = performance.now()
    const { boxes, stats } = await detectFacesMultiScale(grayToChannel(gray), gray.width, gray.height, stumps, 24, {
      scaleFactor: 1.25,
      minScale: 0.14,
      step: 2,
      thrRatio: vjThr.value,
      minBoxPx: 65,
    })
    const ms = Math.round(performance.now() - t0)
    const total = stats.reduce((a, s) => a + s.total, 0)
    const rej = stats.reduce((a, s) => a + s.rejected, 0)
    drawVjTestResult(gray, boxes)
    vjTestInfo.value = { found: boxes.length, total, rejRate: rej / total, ms }
  } finally {
    vjTestBusy.value = false
  }
}

function drawVjTestResult(gray: ImageData, boxes: DetBox[]) {
  const cv = vjTestCv.value
  if (!cv) return
  const maxW = 500
  const scale = maxW / gray.width
  cv.width = Math.round(gray.width * scale)
  cv.height = Math.round(gray.height * scale)
  const ctx = ctxOf(cv)
  const tmp = document.createElement('canvas')
  tmp.width = gray.width
  tmp.height = gray.height
  tmp.getContext('2d')!.putImageData(gray, 0, 0)
  ctx.drawImage(tmp, 0, 0, cv.width, cv.height)
  ctx.strokeStyle = '#16a34a'
  ctx.lineWidth = 2
  ctx.font = 'bold 11px sans-serif'
  for (const b of boxes) {
    ctx.strokeRect(b.x * scale, b.y * scale, b.w * scale, b.h * scale)
    ctx.fillStyle = '#16a34a'
    ctx.fillText(b.score.toFixed(2), b.x * scale + 2, b.y * scale + 12)
  }
}

// ---- VJ 摄像头实时检测 ----
const vjCamOn = ref(false)
const vjFps = ref(0)
let vjCamRaf = 0
let vjCamBusy = false
let vjCamFrames = 0
let vjCamFpsT = 0

async function startVjCam() {
  if (!vjStumps) return
  const ok = await startCam()
  if (!ok) return
  vjCamOn.value = true
  vjCamFrames = 0
  vjCamFpsT = performance.now()
  vjCamLoop()
}

function stopVjCam() {
  vjCamOn.value = false
  cancelAnimationFrame(vjCamRaf)
  vjCamBusy = false
  if (vjFps.value !== 0) vjFps.value = 0
}

function vjCamLoop() {
  vjCamRaf = requestAnimationFrame(vjCamLoop)
  if (!vjCamOn.value || vjCamBusy || !vjStumps) return
  if (camVideo.readyState < 2 || !camVideo.videoWidth) return
  vjCamBusy = true
  const W = 320
  const H = Math.max(2, Math.round((camVideo.videoHeight / camVideo.videoWidth) * W))
  const cv = vjCamCv.value
  if (!cv) {
    vjCamBusy = false
    return
  }
  cv.width = W
  cv.height = H
  const ctx = ctxOf(cv)
  ctx.drawImage(camVideo, 0, 0, W, H)
  const data = ctx.getImageData(0, 0, W, H).data
  const gray = new Uint8ClampedArray(W * H)
  for (let p = 0; p < W * H; p++) {
    gray[p] = data[p * 4] * 0.299 + data[p * 4 + 1] * 0.587 + data[p * 4 + 2] * 0.114
  }
  const g = gray
  void detectFacesMultiScale(g, W, H, vjStumps, 24, {
    scaleFactor: 1.2,
    minScale: 0.15,
    step: 2,
    thrRatio: vjThr.value,
    minBoxPx: 65,
  }).then((res) => {
    ctx.drawImage(camVideo, 0, 0, W, H)
    ctx.strokeStyle = '#16a34a'
    ctx.lineWidth = 2
    for (const b of res.boxes) {
      ctx.strokeRect(b.x, b.y, b.w, b.h)
    }
    vjCamFrames++
    const now = performance.now()
    if (now - vjCamFpsT >= 1000) {
      vjFps.value = vjCamFrames
      vjCamFrames = 0
      vjCamFpsT = now
    }
    vjCamBusy = false
  })
}

// ==================== Tab 4：YOLOv8n 推理 ====================

let yoloSession: YoloSession | null = null
const yoloLoading = ref(false)
const yoloProgress = ref(0)
const yoloReady = ref(false)
const yoloError = ref('')
const yoloBusy = ref(false)
const yoloCv = ref<HTMLCanvasElement | null>(null)
const yoloCurLabel = ref('')
const yoloTime = ref(0)
const yoloRaw = ref(0)
const yoloFinal = ref(0)
const yoloConf = ref(0.25)
const yoloIou = ref(0.45)

const yoloSamples = [
  { id: 'bus', label: 'bus.jpg（公交车 + 行人）', file: 'coco_bus.jpg' },
  { id: 'zidane', label: 'zidane.jpg（双人）', file: 'coco_zidane.jpg' },
  { id: 'dog', label: 'dog.jpg（狗）', file: 'resnet_dog.jpg' },
  { id: 'truck', label: 'truck.jpg（卡车）', file: 'resnet_truck.jpg' },
]

async function loadYolo() {
  if (yoloLoading.value || yoloReady.value) return
  yoloLoading.value = true
  yoloError.value = ''
  try {
    yoloSession = await createYoloSession((f) => {
      yoloProgress.value = f
    })
    yoloReady.value = true
  } catch (e) {
    yoloError.value = '模型加载失败：' + String(e)
  } finally {
    yoloLoading.value = false
  }
}

async function runYoloSrc(src: HTMLImageElement | HTMLCanvasElement, label: string) {
  if (!yoloSession || yoloBusy.value) return
  const session = yoloSession
  yoloBusy.value = true
  yoloCurLabel.value = label
  await nextTick()
  try {
    const res = await runYolo(session, src, yoloConf.value, yoloIou.value)
    yoloTime.value = res.timeMs
    yoloRaw.value = res.rawCount
    yoloFinal.value = res.boxes.length
    drawYoloResult(src, res.boxes)
  } catch (e) {
    yoloError.value = '推理失败：' + String(e)
  } finally {
    yoloBusy.value = false
  }
}

function drawYoloResult(src: HTMLImageElement | HTMLCanvasElement, boxes: YoloBox[]) {
  const cv = yoloCv.value
  if (!cv) return
  const [sw, sh] = srcSize(src)
  const maxW = 560
  const scale = maxW / sw
  cv.width = Math.round(sw * scale)
  cv.height = Math.round(sh * scale)
  const ctx = ctxOf(cv)
  ctx.drawImage(src, 0, 0, cv.width, cv.height)
  ctx.font = 'bold 12px sans-serif'
  for (const b of boxes) {
    const hue = (b.classId * 47) % 360
    const color = `hsl(${hue} 75% 45%)`
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.strokeRect(b.x1 * scale, b.y1 * scale, (b.x2 - b.x1) * scale, (b.y2 - b.y1) * scale)
    const text = `${b.name} ${(b.score * 100).toFixed(0)}%`
    const tw = ctx.measureText(text).width
    ctx.fillStyle = color
    ctx.fillRect(b.x1 * scale, Math.max(0, b.y1 * scale - 16), tw + 8, 16)
    ctx.fillStyle = '#fff'
    ctx.fillText(text, b.x1 * scale + 4, Math.max(12, b.y1 * scale - 4))
  }
}

async function pickYoloSample(file: string) {
  if (!yoloReady.value || yoloBusy.value) return
  const img = await loadImage(BASE + file)
  await runYoloSrc(img, file)
}

function onYoloFile(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  if (!f || !yoloReady.value) return
  const url = URL.createObjectURL(f)
  const img = new Image()
  img.onload = () => {
    void runYoloSrc(img, f.name)
    URL.revokeObjectURL(url)
  }
  img.src = url
}

// ---- YOLO 摄像头实时 ----
const yoloCamOn = ref(false)
const yoloLowFps = ref(true)
const yoloFps = ref(0)
let yoloCamRaf = 0
let yoloCamBusy = false
let yoloCamFrames = 0
let yoloCamFpsT = 0
let yoloCamSkip = 0
const yoloCamCv = ref<HTMLCanvasElement | null>(null)

async function startYoloCam() {
  if (!yoloSession) return
  const ok = await startCam()
  if (!ok) return
  yoloCamOn.value = true
  yoloCamFrames = 0
  yoloCamFpsT = performance.now()
  yoloCamLoop()
}

function stopYoloCam() {
  yoloCamOn.value = false
  cancelAnimationFrame(yoloCamRaf)
  yoloCamBusy = false
  if (yoloFps.value !== 0) yoloFps.value = 0
}

function yoloCamLoop() {
  yoloCamRaf = requestAnimationFrame(yoloCamLoop)
  if (!yoloCamOn.value || yoloCamBusy || !yoloSession) return
  if (camVideo.readyState < 2) return
  yoloCamSkip++
  if (yoloLowFps.value && yoloCamSkip % 2 === 1) return
  yoloCamBusy = true
  const W = 480
  const H = Math.max(2, Math.round((camVideo.videoHeight / camVideo.videoWidth) * W))
  const cv = yoloCamCv.value
  if (!cv) {
    yoloCamBusy = false
    return
  }
  cv.width = W
  cv.height = H
  const ctx = ctxOf(cv)
  ctx.drawImage(camVideo, 0, 0, W, H)
  void runYolo(yoloSession, cv, yoloConf.value, yoloIou.value)
    .then((res) => {
      ctx.drawImage(camVideo, 0, 0, W, H)
      const scale = W / 480
      ctx.font = 'bold 11px sans-serif'
      for (const b of res.boxes) {
        const hue = (b.classId * 47) % 360
        const color = `hsl(${hue} 75% 45%)`
        ctx.strokeStyle = color
        ctx.lineWidth = 2
        ctx.strokeRect(b.x1 * scale, b.y1 * scale, (b.x2 - b.x1) * scale, (b.y2 - b.y1) * scale)
        // 标签：类别名 + 置信度百分比（与样例图检测一致）
        const label = `${b.name} ${(b.score * 100).toFixed(0)}%`
        ctx.fillStyle = color
        ctx.fillRect(b.x1 * scale, Math.max(0, b.y1 * scale - 14), ctx.measureText(label).width + 8, 14)
        ctx.fillStyle = '#fff'
        ctx.fillText(label, b.x1 * scale + 4, Math.max(11, b.y1 * scale - 3))
      }
      yoloCamFrames++
      const now = performance.now()
      if (now - yoloCamFpsT >= 1000) {
        yoloFps.value = yoloCamFrames
        yoloCamFrames = 0
        yoloCamFpsT = now
      }
      yoloCamBusy = false
    })
    .catch(() => {
      yoloCamBusy = false
    })
}

onBeforeUnmount(() => {
  stopNmsAuto()
  stopVjCam()
  stopYoloCam()
})

// ==================== 代码块（数据与代码 Tab） ====================

const integralCode = `// 积分图：一次遍历构建，(x,y) 处 = 左上角所有像素之和
export function integralImage(gray, w, h) {
  const iw = w + 1
  const int = new Float64Array(iw * (h + 1))
  for (let y = 0; y < h; y++) {
    let rowSum = 0
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x]
      int[(y + 1) * iw + x + 1] = int[y * iw + x + 1] + rowSum
    }
  }
  return int
}

// 任意矩形灰度和：只需 4 次查表（O(1)，与矩形大小无关）
export function rectSum(int, iw, x, y, w, h) {
  return int[(y + h) * iw + x + w] - int[y * iw + x + w]
       - int[(y + h) * iw + x]     + int[y * iw + x]   // D − B − C + A
}`

const boostCode = `// AdaBoost：每轮挑加权误差最小的弱分类器，组合成强分类器
for (let r = 0; r < rounds; r++) {
  // 1) 遍历特征池，对每个特征：
  //    样本按特征值排序 → 扫描所有分割点，前缀和 O(n) 求
  //    err(+1) = 分割点下方正样本权重 + 上方负样本权重
  //    err(−1) = 分割点下方负样本权重 + 上方正样本权重
  //    取全局最小的 (特征, 阈值, 极性)
  const { feature, threshold, polarity, error } = pickBest(features, weights)

  // 2) 弱分类器权重：误差越小话语权越大
  const alpha = 0.5 * Math.log((1 - error) / Math.max(error, 1e-6))

  // 3) 更新样本权重：错分样本加重，供下一轮重点学习
  samples.forEach((s, i) => {
    const h = polarity * (haarValue(s.integral, feature) > threshold ? 1 : -1)
    weights[i] *= Math.exp(-alpha * s.y * h)
  })
  normalize(weights) // 权重和归 1
}`

const yoloCode = `// YOLOv8n 输出 1×84×8400：每列 = 一个锚点的预测
//   row0~3: cx, cy, w, h（640 尺度坐标）
//   row4~83: 80 类分数（已 sigmoid）
for (let a = 0; a < 8400; a++) {
  let bestC = 0, bestS = 0
  for (let c = 0; c < 80; c++) {
    const s = out[(4 + c) * 8400 + a]
    if (s > bestS) { bestS = s; bestC = c }
  }
  if (bestS < confThr) continue          // 置信度过滤
  const cx = out[a], cy = out[8400 + a]
  const w = out[2 * 8400 + a], h = out[3 * 8400 + a]
  candidates.push({ x1: cx - w / 2, y1: cy - h / 2,
                    x2: cx + w / 2, y2: cy + h / 2,
                    score: bestS, classId: bestC })
}
// NMS：按分数降序，抑制与保留框 IoU 超阈值的重复框
const order = candidates.sort((a, b) => b.score - a.score)
for (const box of order) {
  if (keep.every((k) => boxIoU(box, k) <= iouThr)) keep.push(box)
}`
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ============ 演示 ============ -->
    <template #demo>
      <div class="space-y-4" @vue:mounted="onDemoMounted">
        <!-- 子页切换 -->
        <div class="card flex flex-wrap items-center gap-2 p-3">
          <span class="mr-1 text-xs font-medium text-stone-500">选择内容：</span>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'iou' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('iou')"
          >
            IoU 与 NMS 概念工具
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'vj' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('vj')"
          >
            传统路线 · Viola-Jones
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'yolo-p' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('yolo-p')"
          >
            深度学习 · YOLO 原理
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'yolo-i' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('yolo-i')"
          >
            YOLOv8n 实时推理
          </button>
        </div>

        <!-- ===== 概念工具：IoU / NMS ===== -->
        <div v-if="subTab === 'iou'" class="space-y-4">
          <div class="grid gap-4 lg:grid-cols-2">
            <!-- IoU 计算器 -->
            <div class="card space-y-3 p-4">
              <h3 class="text-sm font-semibold text-ink">IoU 计算器（拖动滑块移动 B 框）</h3>
              <canvas ref="iouCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <div class="grid grid-cols-2 gap-2">
                <ParamSlider v-model="iouBx" label="B 框 x" :min="0" :max="260" :step="1" />
                <ParamSlider v-model="iouBy" label="B 框 y" :min="0" :max="200" :step="1" />
                <ParamSlider v-model="iouBw" label="B 框宽" :min="20" :max="240" :step="1" />
                <ParamSlider v-model="iouBh" label="B 框高" :min="18" :max="180" :step="1" />
              </div>
              <div class="rounded-lg bg-stone-50 p-3 font-mono text-xs leading-relaxed text-stone-700">
                A 面积 = {{ iouInfo.areaA }}，B 面积 = {{ iouInfo.areaB }}<br />
                交集 = {{ iouInfo.inter }}，并集 = {{ iouInfo.union }}<br />
                <span class="text-base font-bold text-brand-700">
                  IoU = 交集 / 并集 = {{ iouInfo.iou.toFixed(3) }}
                </span>
              </div>
              <p class="text-xs text-stone-500">
                IoU ∈ [0, 1]：0 完全不重叠，1 完全重合。检测任务中 IoU &gt; 0.5 通常认为「命中同一目标」，是评价框重合度的核心指标。
              </p>
            </div>
            <!-- NMS 过程演示 -->
            <div class="card space-y-3 p-4">
              <h3 class="text-sm font-semibold text-ink">NMS 过程动画（5 个候选框）</h3>
              <div class="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  class="cursor-pointer rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-700"
                  @click="toggleNmsAuto"
                >
                  {{ nmsAutoOn ? '暂停' : nmsStepIdx >= nmsDemoBoxes.length ? '重新播放' : '自动播放' }}
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg bg-stone-100 px-3 py-1.5 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-200"
                  @click="stepNms"
                >
                  单步执行
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg bg-stone-100 px-3 py-1.5 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-200"
                  @click="resetNms"
                >
                  重置
                </button>
                <div class="w-40">
                  <ParamSlider v-model="nmsThr" label="IoU 阈值" :min="0.2" :max="0.9" :step="0.05" />
                </div>
              </div>
              <canvas ref="nmsCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <div class="max-h-28 space-y-1 overflow-y-auto rounded-lg bg-stone-50 p-2 font-mono text-xs text-stone-600">
                <p v-for="(line, i) in nmsLog" :key="i">{{ line }}</p>
                <p v-if="nmsLog.length === 0" class="text-stone-400">点击「自动播放」观察：按分数降序逐个处理，重叠的重复框被抑制…</p>
              </div>
              <p class="text-xs text-stone-500">
                同一目标常被检出多个重叠框。NMS 按置信度从高到低排序，依次保留最高分框、抑制与它 IoU 超过阈值的其余框——检测模型输出的「干净结果」都经过这一步。
              </p>
            </div>
          </div>
        </div>

        <!-- ===== 传统路线：Viola-Jones ===== -->
        <div v-else-if="subTab === 'vj'" class="space-y-4">
          <!-- Haar 特征五型 -->
          <div class="card p-4">
            <h3 class="mb-2 text-sm font-semibold text-ink">Haar 特征：5 种黑白矩形模板（白 = + 区域，黑 = − 区域，特征值 = 白灰度和 − 黑灰度和）</h3>
            <canvas ref="vjHaarCv" class="mx-auto rounded ring-1 ring-stone-200" />
            <p class="mt-2 text-center text-xs text-stone-500">
              单个矩形和用积分图 O(1) 计算 → 任意位置、任意尺寸的 Haar 特征都能瞬间求值，这是 VJ 能实时跑的根本原因
            </p>
          </div>

          <!-- 积分图原理 -->
          <div class="card p-4">
            <h3 class="mb-2 text-sm font-semibold text-ink">积分图：矩形和 = D − B − C + A（4 次查表）</h3>
            <div class="flex flex-wrap items-start justify-center gap-6">
              <div>
                <p class="mb-1 text-xs text-stone-500">原图（灰度）</p>
                <table class="border-collapse font-mono text-sm">
                  <tr><td class="border border-stone-300 px-3 py-1.5 text-center">1</td><td class="border border-stone-300 px-3 py-1.5 text-center">2</td><td class="border border-stone-300 px-3 py-1.5 text-center">3</td></tr>
                  <tr><td class="border border-stone-300 px-3 py-1.5 text-center">4</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-amber-100">5</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-amber-100">6</td></tr>
                  <tr><td class="border border-stone-300 px-3 py-1.5 text-center">7</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-amber-100">8</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-amber-100">9</td></tr>
                </table>
              </div>
              <div>
                <p class="mb-1 text-xs text-stone-500">积分图（每格 = 左上角区域和）</p>
                <table class="border-collapse font-mono text-sm">
                  <tr><td class="border border-stone-300 px-3 py-1.5 text-center text-stone-300">0</td><td class="border border-stone-300 px-3 py-1.5 text-center text-stone-300">0</td><td class="border border-stone-300 px-3 py-1.5 text-center text-stone-300">0</td><td class="border border-stone-300 px-3 py-1.5 text-center text-stone-300">0</td></tr>
                  <tr><td class="border border-stone-300 px-3 py-1.5 text-center text-stone-300">0</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-sky-100">1</td><td class="border border-stone-300 px-3 py-1.5 text-center">3</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-rose-100">6</td></tr>
                  <tr><td class="border border-stone-300 px-3 py-1.5 text-center text-stone-300">0</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-sky-100">5</td><td class="border border-stone-300 px-3 py-1.5 text-center">12</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-rose-100">21</td></tr>
                  <tr><td class="border border-stone-300 px-3 py-1.5 text-center text-stone-300">0</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-sky-100">12</td><td class="border border-stone-300 px-3 py-1.5 text-center">27</td><td class="border border-stone-300 px-3 py-1.5 text-center bg-rose-100">45</td></tr>
                </table>
              </div>
              <div class="max-w-xs self-center rounded-lg bg-stone-50 p-3 font-mono text-xs leading-relaxed text-stone-700">
                阴影区域和<br />
                = D − B − C + A<br />
                = 45 − 12 − 6 + 1 = <b>28</b><br />
                <span class="text-stone-500">（= 5+6+8+9 ✓）</span>
              </div>
            </div>
          </div>

          <!-- 训练 -->
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-4">
              <h3 class="text-sm font-semibold text-ink">AdaBoost 训练（浏览器内真实训练）</h3>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="vjPhase === 'prep' || vjPhase === 'train'"
                @click="startVjTraining"
              >
                {{ vjPhase === 'prep' || vjPhase === 'train' ? '训练中…' : vjPhase === 'done' ? '重新训练' : '开始训练' }}
              </button>
              <span v-if="vjPhase !== 'idle'" class="text-xs text-stone-500">{{ vjStatusText }}</span>
              <span v-else-if="vjLastError" class="text-xs text-red-600">{{ vjLastError }}</span>
              <span v-else class="text-xs text-stone-500">
                正样本 160 张（LFW 网格 20 脸 × 8 增强）+ 负样本 800 张（场景裁剪 + 文字标签条）→ 400 特征 × 30 轮
              </span>
            </div>

            <div class="grid gap-4 lg:grid-cols-2">
              <div>
                <h4 class="mb-1 text-xs font-medium text-stone-500">每轮加权误差与训练准确率</h4>
                <canvas ref="vjCurveCv" class="mx-auto max-w-full rounded ring-1 ring-stone-200" />
              </div>
              <div>
                <h4 class="mb-1 text-xs font-medium text-stone-500">本轮选中的 Haar 特征（24×24 检测窗口内）</h4>
                <canvas ref="vjFeatCv" class="mx-auto rounded ring-1 ring-stone-200" />
                <p class="mt-1 text-center text-xs text-stone-500">
                  每轮选出一个「最有用」的特征：人脸上眼鼻区域明暗对比强，早期轮次常选中眼部横向特征
                </p>
              </div>
            </div>

            <p v-if="vjPhase === 'done'" class="rounded-lg bg-emerald-50 p-2 text-center text-xs font-medium text-emerald-700">
              ✓ 训练完成：{{ vjStatText }}
            </p>
          </div>

          <!-- 训练样本 -->
          <div v-if="vjPhase === 'done'" class="grid gap-4 lg:grid-cols-2">
            <div class="card p-4">
              <h4 class="mb-2 text-sm font-semibold text-ink">正样本（24×24 人脸，含 8 种增强，展示前 40 张）</h4>
              <canvas ref="vjPosCv" class="mx-auto max-w-full rounded ring-1 ring-stone-200" />
            </div>
            <div class="card p-4">
              <h4 class="mb-2 text-sm font-semibold text-ink">负样本（场景随机裁剪，展示前 40 张）</h4>
              <canvas ref="vjNegCv" class="mx-auto max-w-full rounded ring-1 ring-stone-200" />
            </div>
          </div>

          <!-- 样例图检测 -->
          <div v-if="vjPhase === 'done'" class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-4">
              <h3 class="text-sm font-semibold text-ink">样例图检测（LFW 人脸网格）</h3>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="vjTestBusy"
                @click="runVjTest"
              >
                {{ vjTestBusy ? '检测中…' : '运行检测' }}
              </button>
              <div class="w-44">
                <ParamSlider v-model="vjThr" label="阈值比例 thrRatio" :min="0.1" :max="0.5" :step="0.05" />
                <p class="text-center text-xs text-stone-500">
                  阈值 = thrRatio × Σα：调高越严格（框越少、漏检越多），调低越宽松（框越多、误检越多）
                </p>
              </div>
              <span v-if="vjTestInfo" class="text-xs text-stone-500">
                检出 {{ vjTestInfo.found }} 个框 · 滑窗 {{ vjTestInfo.total.toLocaleString() }} 个 ·
                提前拒绝 {{ (vjTestInfo.rejRate * 100).toFixed(1) }}% · 耗时 {{ vjTestInfo.ms }} ms
              </span>
            </div>
            <canvas ref="vjTestCv" class="mx-auto rounded ring-1 ring-stone-200" />
            <p class="text-center text-xs text-stone-500">
              多尺度图像金字塔 + 滑窗扫描；每个窗口先按局部均值/标准差做光照归一化（与训练补丁同分布），绝大多数非人脸窗口在前几个弱分类器处就被「提前拒绝」（级联思想）
            </p>
          </div>

          <!-- 摄像头实时 -->
          <div v-if="vjPhase === 'done'" class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-4">
              <h3 class="text-sm font-semibold text-ink">摄像头实时检测（刚训练出的分类器）</h3>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-rose-700"
                @click="vjCamOn ? stopVjCam() : startVjCam()"
              >
                {{ vjCamOn ? '停止摄像头' : '打开摄像头' }}
              </button>
              <span v-if="vjCamOn" class="font-mono text-xs text-stone-500">实时 {{ vjFps }} fps</span>
              <span v-if="camError" class="text-xs text-rose-600">{{ camError }}</span>
            </div>
            <canvas ref="vjCamCv" class="mx-auto rounded ring-1 ring-stone-200" />
            <p class="text-center text-xs text-stone-500">
              每帧：灰度化 → 亮度归一化 → 多尺度 Haar 特征打分（提前拒绝）→ NMS 合并，全程在浏览器 CPU 上完成
            </p>
          </div>
        </div>

        <!-- ===== 深度学习：YOLO 原理 ===== -->
        <div v-else-if="subTab === 'yolo-p'" class="space-y-4">
          <div class="card p-5">
            <h3 class="mb-3 text-sm font-semibold text-ink">单阶段思想：一次前向，直接回归框与类别</h3>
            <div class="flex flex-wrap items-center gap-2 font-mono text-xs">
              <span class="rounded-lg bg-stone-100 px-3 py-2 text-stone-700">输入 640×640×3</span>
              <span class="text-stone-400">→</span>
              <span class="rounded-lg bg-indigo-100 px-3 py-2 text-indigo-700">Backbone<br />CSPDarknet</span>
              <span class="text-stone-400">→</span>
              <span class="rounded-lg bg-indigo-100 px-3 py-2 text-indigo-700">Neck<br />PAN-FPN</span>
              <span class="text-stone-400">→</span>
              <span class="rounded-lg bg-indigo-100 px-3 py-2 text-indigo-700">Head<br />1×1 卷积</span>
              <span class="text-stone-400">→</span>
              <span class="rounded-lg bg-brand-100 px-3 py-2 text-brand-700">输出 1×84×8400<br />（3 个尺度网格）</span>
            </div>
            <ul class="mt-3 list-disc space-y-1 pl-5 text-sm text-stone-600">
              <li><b>8400 = 80×80 + 40×40 + 20×20</b>：三个尺度网格，大网格抓小目标、小网格抓大目标（多尺度检测）</li>
              <li><b>84 = 4 + 80</b>：每格预测框中心 (cx, cy)、宽高 (w, h) 与 80 个 COCO 类别分数</li>
              <li>与两阶段方法（R-CNN 系列）不同：<b>没有候选区域提取步骤</b>，一次前向出全部结果，速度可达实时</li>
            </ul>
          </div>

          <div class="grid gap-4 lg:grid-cols-2">
            <div class="card p-5">
              <h3 class="mb-3 text-sm font-semibold text-ink">网格划分：每个格子负责预测中心落在其中的目标</h3>
              <svg viewBox="0 0 260 210" class="mx-auto w-full max-w-xs">
                <rect x="10" y="10" width="190" height="190" fill="#fff" stroke="#d6d3d1" />
                <g v-for="i in 6" :key="'v' + i">
                  <line :x1="10 + i * 27.14" y1="10" :x2="10 + i * 27.14" y2="200" stroke="#e7e5e4" />
                </g>
                <g v-for="j in 6" :key="'h' + j">
                  <line x1="10" :y1="10 + j * 27.14" x2="200" :y2="10 + j * 27.14" stroke="#e7e5e4" />
                </g>
                <rect x="91.4" y="91.4" width="27.14" height="27.14" fill="#fbbf24" opacity="0.35" />
                <rect x="100" y="80" width="90" height="70" fill="none" stroke="#16a34a" stroke-width="2" />
                <circle cx="145" cy="115" r="3" fill="#dc2626" />
                <text x="210" y="60" font-size="11" fill="#57534e">中心 (cx,cy) 落在黄色格</text>
                <text x="210" y="80" font-size="11" fill="#16a34a">该格预测此框</text>
                <text x="210" y="100" font-size="11" fill="#dc2626">框中心点</text>
                <text x="210" y="120" font-size="11" fill="#f59e0b">负责该目标的格子</text>
              </svg>
              <p class="mt-2 text-xs leading-relaxed text-stone-500">
                训练时用「中心点归属」分配正样本：目标中心落在哪个格子，哪个格子负责预测它（配合 anchor 与分配策略），输出张量中的 8400 个位置与三个尺度网格一一对应。
              </p>
            </div>

            <div class="card p-5">
              <h3 class="mb-3 text-sm font-semibold text-ink">Anchor 锚框：不同宽高比的预设框</h3>
              <svg viewBox="0 0 260 210" class="mx-auto w-full max-w-xs">
                <rect x="20" y="30" width="150" height="150" fill="#fff" stroke="#d6d3d1" />
                <rect x="55" y="30" width="80" height="150" fill="none" stroke="#f59e0b" stroke-width="2" />
                <rect x="20" y="70" width="150" height="70" fill="none" stroke="#16a34a" stroke-width="2" />
                <rect x="55" y="70" width="80" height="70" fill="none" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 3" />
                <circle cx="95" cy="105" r="3" fill="#57534e" />
                <text x="190" y="60" font-size="11" fill="#f59e0b">高瘦 anchor</text>
                <text x="190" y="80" font-size="11" fill="#16a34a">扁平 anchor</text>
                <text x="190" y="100" font-size="11" fill="#dc2626">方形 anchor</text>
                <text x="190" y="120" font-size="11" fill="#57534e">格子中心</text>
              </svg>
              <p class="mt-2 text-xs leading-relaxed text-stone-500">
                预设多种宽高比的锚框，模型只回归「相对锚框的偏移 (tx, ty, tw, th)」，比直接回归绝对坐标更容易学习——行人和公交车的宽高比天然不同。
              </p>
            </div>
          </div>

          <div class="card p-5">
            <h3 class="mb-3 text-sm font-semibold text-ink">两阶段 vs 单阶段演进</h3>
            <table class="w-full text-sm">
              <thead>
                <tr class="border-b border-stone-200 text-left text-xs text-stone-400">
                  <th class="pb-2 font-medium">方法</th>
                  <th class="pb-2 font-medium">候选区域</th>
                  <th class="pb-2 font-medium">分类/回归</th>
                  <th class="pb-2 font-medium">特点</th>
                </tr>
              </thead>
              <tbody class="text-stone-600">
                <tr class="border-b border-stone-100">
                  <td class="py-2 pr-3 font-medium text-stone-800">R-CNN</td>
                  <td class="py-2 pr-3">选择性搜索 ~2000 个</td>
                  <td class="py-2 pr-3">每个候选独立过 CNN + SVM</td>
                  <td class="py-2">极慢，但开创「CNN 检测」范式</td>
                </tr>
                <tr class="border-b border-stone-100">
                  <td class="py-2 pr-3 font-medium text-stone-800">Fast R-CNN</td>
                  <td class="py-2 pr-3">选择性搜索</td>
                  <td class="py-2 pr-3">整图一次卷积 + RoI 池化共享特征</td>
                  <td class="py-2">快一个数量级</td>
                </tr>
                <tr class="border-b border-stone-100">
                  <td class="py-2 pr-3 font-medium text-stone-800">Faster R-CNN</td>
                  <td class="py-2 pr-3">RPN 网络学习生成</td>
                  <td class="py-2 pr-3">端到端联合训练</td>
                  <td class="py-2">两阶段精度标杆</td>
                </tr>
                <tr>
                  <td class="py-2 pr-3 font-medium text-stone-800">YOLO</td>
                  <td class="py-2 pr-3">无（网格直接回归）</td>
                  <td class="py-2 pr-3">一次前向同时输出框与类别</td>
                  <td class="py-2"><b>单阶段、实时（本页演示的 YOLOv8n 可在浏览器跑）</b></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- ===== YOLOv8n 实时推理 ===== -->
        <div v-else class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-4">
              <h3 class="text-sm font-semibold text-ink">YOLOv8n 推理（onnxruntime-web · wasm 后端 · 模型约 12.5MB）</h3>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="yoloLoading || yoloReady"
                @click="loadYolo"
              >
                {{ yoloLoading ? `加载中 ${(yoloProgress * 100).toFixed(0)}%` : yoloReady ? '模型已加载' : '加载模型' }}
              </button>
              <span v-if="yoloError" class="text-xs text-rose-600">{{ yoloError }}</span>
            </div>
            <div v-if="yoloLoading" class="h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
              <div class="h-full bg-brand-600 transition-all" :style="{ width: `${yoloProgress * 100}%` }" />
            </div>
            <div v-if="yoloReady" class="flex flex-wrap items-center gap-3">
              <span class="text-xs font-medium text-stone-500">样例图：</span>
              <button
                v-for="s in yoloSamples"
                :key="s.id"
                type="button"
                class="cursor-pointer rounded-lg bg-stone-100 px-3 py-1.5 text-sm text-stone-600 transition-colors hover:bg-stone-200 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="yoloBusy"
                @click="pickYoloSample(s.file)"
              >
                {{ s.label }}
              </button>
              <label class="cursor-pointer rounded-lg bg-stone-100 px-3 py-1.5 text-sm text-stone-600 transition-colors hover:bg-stone-200">
                上传图片
                <input type="file" accept="image/*" class="hidden" @change="onYoloFile" />
              </label>
            </div>
            <div v-if="yoloReady" class="flex flex-wrap items-center gap-4">
              <div class="w-44">
                <ParamSlider v-model="yoloConf" label="置信度阈值" :min="0.1" :max="0.7" :step="0.05" />
              </div>
              <div class="w-44">
                <ParamSlider v-model="yoloIou" label="NMS IoU 阈值" :min="0.1" :max="0.9" :step="0.05" />
              </div>
              <span v-if="yoloTime > 0" class="font-mono text-xs text-stone-500">
                候选框 {{ yoloRaw }} → NMS 后 {{ yoloFinal }} 个 · 推理耗时 {{ yoloTime.toFixed(0) }} ms
              </span>
            </div>
          </div>

          <div class="card p-4">
            <h4 class="mb-2 text-sm font-semibold text-ink">
              检测结果{{ yoloCurLabel ? `（${yoloCurLabel}）` : '' }}
              <span v-if="yoloBusy" class="ml-2 text-xs font-normal text-stone-400">推理中…</span>
            </h4>
            <canvas ref="yoloCv" class="mx-auto rounded ring-1 ring-stone-200" />
            <p class="mt-2 text-center text-xs text-stone-500">
              letterbox 等比缩放到 640×640 → 归一化 → 前向推理 → 解码 8400 个预测 → 置信度过滤 → NMS → 框映射回原图
            </p>
          </div>

          <div v-if="yoloReady" class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-4">
              <h3 class="text-sm font-semibold text-ink">摄像头实时检测（wasm 推理）</h3>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-rose-700"
                @click="yoloCamOn ? stopYoloCam() : startYoloCam()"
              >
                {{ yoloCamOn ? '停止摄像头' : '打开摄像头' }}
              </button>
              <label class="flex cursor-pointer items-center gap-1.5 text-xs text-stone-600">
                <input v-model="yoloLowFps" type="checkbox" class="accent-brand-600" />
                低帧率模式（隔帧推理）
              </label>
              <span v-if="yoloCamOn" class="font-mono text-xs text-stone-500">实时 {{ yoloFps }} fps</span>
              <span v-if="camError" class="text-xs text-rose-600">{{ camError }}</span>
            </div>
            <canvas ref="yoloCamCv" class="mx-auto rounded ring-1 ring-stone-200" />
          </div>
        </div>
      </div>
    </template>

    <!-- ============ 过程 ============ -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">传统路线 · Viola-Jones 级联人脸检测</h2>
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <template v-for="(s, i) in ['灰度化', '光照归一化', '积分图', '多尺度滑窗', 'Haar 特征打分（提前拒绝）', '强分类器加权和', 'NMS 合并', '输出人脸框']" :key="s">
              <span v-if="i > 0" class="text-stone-400">→</span>
              <span class="rounded-lg bg-teal-50 px-2.5 py-1.5 font-medium text-teal-700">{{ s }}</span>
            </template>
          </div>
          <p class="mt-3 text-sm leading-relaxed text-stone-600">
            VJ 是 2001 年第一个实用级实时人脸检测器，三件套缺一不可：<b>Haar 特征</b>描述局部明暗结构（眼部比脸颊暗等），
            <b>积分图</b>让每个矩形和 O(1) 求得（否则数万特征根本无法实时计算），
            <b>AdaBoost</b>从海量特征中挑出最有效的几百个组成强分类器，并借助「级联 + 提前拒绝」让大多数非人脸窗口在最初几级就被快速否决。
            演示页中「开始训练」按钮跑的就是完整训练流程，「样例图检测」展示多尺度滑窗与提前拒绝统计。
          </p>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">深度学习路线 · YOLOv8n</h2>
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <template v-for="(s, i) in ['输入图像', 'letterbox 640×640', '归一化 /255', 'CSPDarknet + PAN-FPN 前向', '解码 1×84×8400', '置信度过滤', 'NMS', '输出检测框']" :key="s">
              <span v-if="i > 0" class="text-stone-400">→</span>
              <span class="rounded-lg bg-indigo-50 px-2.5 py-1.5 font-medium text-indigo-700">{{ s }}</span>
            </template>
          </div>
          <p class="mt-3 text-sm leading-relaxed text-stone-600">
            YOLO 把检测当作<b>回归问题</b>：整张图过一次 CNN，直接在三个尺度网格上回归 8400 个候选框与 80 类分数，
            没有候选区域提取这一步，因此能做到实时。本页通过 onnxruntime-web 在浏览器 wasm 后端运行官方 YOLOv8n 权重，
            推理结果展示候选框数（NMS 前）与最终框数（NMS 后）的对比。
          </p>
        </div>
      </div>
    </template>

    <!-- ============ 数据与代码 ============ -->
    <template #code>
      <div class="space-y-4">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">积分图与矩形和（lib/objectDetection.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ integralCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">AdaBoost 训练核心（lib/objectDetection.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ boostCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">YOLOv8n 输出解码与 NMS（lib/yolo.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ yoloCode }}</pre>
        </div>
      </div>
    </template>
  </AlgorithmPage>
</template>
