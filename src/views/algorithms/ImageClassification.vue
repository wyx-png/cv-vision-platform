<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import ImageUploader from '@/components/ImageUploader.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import { getAlgorithm } from '@/config/algorithms'
import { loadImage } from '@/lib/image'
import {
  denseSiftDescriptors,
  kmeansCluster,
  bowHistogram,
  trainLinearSvm,
  predictSvm,
  svmScores,
  softmax,
  visualizeVisualWords,
  type KMeansResult,
  type SvmModel,
} from '@/lib/classification'
import {
  createLenet,
  createAdamState,
  createLenetCache,
  createLenetGrads,
  lenetForward,
  lenetBackward,
  lenetZeroGrads,
  lenetAdamUpdate,
  lenetEvaluate,
  lenetPredict,
  type LenetNet,
  type LenetGrads,
  type LenetCache,
  type LenetAdam,
} from '@/lib/lenet'
import {
  createResnetSession,
  classifyResnet,
  type ResnetSession,
  type ResnetResult,
} from '@/lib/resnet'

const meta = getAlgorithm('image-classification')!

const BASE = import.meta.env.BASE_URL + 'datasets/'
const tick = () => new Promise<void>((r) => setTimeout(r, 30))

type SubTab = 'bow' | 'lenet' | 'resnet'
const subTab = ref<SubTab>('bow')

// ==================== 通用画布工具 ====================

function ctxOf(cv: HTMLCanvasElement): CanvasRenderingContext2D {
  return cv.getContext('2d', { willReadFrequently: true })!
}

/** 把 ImageData 放大绘制到目标 canvas（可选覆盖网格） */
function drawScaledTo(cv: HTMLCanvasElement, id: ImageData, scale: number, w: number, h: number) {
  const tmp = document.createElement('canvas')
  tmp.width = id.width
  tmp.height = id.height
  tmp.getContext('2d')!.putImageData(id, 0, 0)
  cv.width = w
  cv.height = h
  const ctx = ctxOf(cv)
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#0b1220'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(tmp, 0, 0, id.width * scale, id.height * scale)
  return ctx
}

// ==================== 路线一：词袋模型 BoW ====================

const BOW_CLASSES = ['竖条纹', '横条纹', '棋盘格', '圆点', '斜纹', '砖纹']
const BOW_TRAIN = 8 // 每类前 8 张训练

const bowSprite = ref<HTMLImageElement | null>(null)
const bowSpriteError = ref('')
const bowCells: ImageData[] = []
const bowK = ref(48)
const bowStage = ref<'idle' | 'features' | 'dict' | 'train' | 'test' | 'ready'>('idle')
const bowBusy = ref(false)
const bowError = ref('')
const bowDescCount = ref(0)
const bowSse = ref<number[]>([])
const bowIters = ref(0)
const bowTrainCurve = ref<{ e: number; acc: number }[]>([])
const bowTestAcc = ref(0)
const bowTestTotal = ref(0)
const bowTestCorrect = ref<boolean[]>([])
const bowSelRow = ref(0)
const bowSelCol = ref(8)
const bowSelIsTest = ref(true)
const bowPredClass = ref(-1)
const bowPredProbs = ref<Float32Array | null>(null)
const bowUploadPred = ref(-1)

const bowStageList = ['features', 'dict', 'train', 'test'] as const
const bowStageNames = ['提取 denseSIFT 特征', 'K-Means 视觉词典', '直方图 + SVM 训练', '测试集评估'] as const

function stageDone(s: (typeof bowStageList)[number]): boolean {
  const cur = bowStageList.indexOf(bowStage.value as (typeof bowStageList)[number])
  return cur > bowStageList.indexOf(s)
}

let bowKmeans: KMeansResult | null = null
let bowSvm: SvmModel | null = null
let bowHists: Float32Array[] = []

// 画布
const bowSiftCv = ref<HTMLCanvasElement | null>(null)
const bowDictCv = ref<HTMLCanvasElement | null>(null)
const bowSseCv = ref<HTMLCanvasElement | null>(null)
const bowTrainCv = ref<HTMLCanvasElement | null>(null)
const bowTestCv = ref<HTMLCanvasElement | null>(null)
const bowHistCv = ref<HTMLCanvasElement | null>(null)
const bowProbsCv = ref<HTMLCanvasElement | null>(null)

async function loadBowSprite() {
  bowSpriteError.value = ''
  try {
    const img = await loadImage(BASE + 'bow_textures.png')
    bowSprite.value = img
    const cv = document.createElement('canvas')
    cv.width = img.naturalWidth
    cv.height = img.naturalHeight
    ctxOf(cv).drawImage(img, 0, 0)
    const sprite = ctxOf(cv).getImageData(0, 0, cv.width, cv.height)
    bowCells.length = 0
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 12; c++) {
        const cell = new ImageData(64, 64)
        for (let y = 0; y < 64; y++) {
          for (let x = 0; x < 64; x++) {
            const sp = ((r * 64 + y) * 768 + c * 64 + x) * 4
            const dp = (y * 64 + x) * 4
            cell.data[dp] = sprite.data[sp]
            cell.data[dp + 1] = sprite.data[sp + 1]
            cell.data[dp + 2] = sprite.data[sp + 2]
            cell.data[dp + 3] = 255
          }
        }
        bowCells.push(cell)
      }
    }
  } catch (e) {
    bowSpriteError.value = e instanceof Error ? e.message : '纹理集加载失败'
  }
}

/** 画出 SIFT 采样网格（样本 0 号：竖条纹） */
function drawBowSift() {
  const cv = bowSiftCv.value
  if (!cv || bowCells.length === 0) return
  const ctx = drawScaledTo(cv, bowCells[0], 4, 256, 256)
  ctx.strokeStyle = 'rgba(255, 90, 90, 0.9)'
  ctx.lineWidth = 1
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.strokeRect(x * 4, y * 4, 64, 64)
    }
  }
  ctx.fillStyle = 'rgba(255, 90, 90, 0.9)'
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.fillRect(x * 4 + 30, y * 4 + 30, 4, 4)
    }
  }
}

function drawBowDict() {
  const cv = bowDictCv.value
  if (!cv || !bowKmeans) return
  const dict = visualizeVisualWords(bowKmeans.centers, 8, 26)
  cv.width = dict.width
  cv.height = dict.height
  ctxOf(cv).putImageData(dict, 0, 0)
}

function drawBowSse() {
  const cv = bowSseCv.value
  if (!cv) return
  const sse = bowSse.value
  cv.width = 300
  cv.height = 180
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 300, 180)
  ctx.strokeStyle = '#e7e5e4'
  ctx.lineWidth = 1
  for (let gy = 0; gy <= 4; gy++) {
    ctx.beginPath()
    ctx.moveTo(0, 10 + gy * 40)
    ctx.lineTo(300, 10 + gy * 40)
    ctx.stroke()
  }
  if (sse.length < 2) return
  const max = Math.max(...sse)
  const min = Math.min(...sse)
  ctx.strokeStyle = '#0ea5e9'
  ctx.lineWidth = 2
  ctx.beginPath()
  sse.forEach((v, i) => {
    const x = 10 + (i / (sse.length - 1)) * 280
    const y = 170 - ((v - min) / Math.max(max - min, 1e-9)) * 150
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.stroke()
  ctx.fillStyle = '#78716c'
  ctx.font = '11px sans-serif'
  ctx.fillText('SSE 随迭代下降', 10, 14)
  ctx.fillText(`初始 ${max.toFixed(0)}`, 200, 14)
  ctx.fillText(`最终 ${min.toFixed(0)}`, 200, 26)
}

function drawBowTrainCurve() {
  const cv = bowTrainCv.value
  if (!cv) return
  const curve = bowTrainCurve.value
  cv.width = 300
  cv.height = 180
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 300, 180)
  ctx.strokeStyle = '#e7e5e4'
  ctx.lineWidth = 1
  for (let gy = 0; gy <= 4; gy++) {
    ctx.beginPath()
    ctx.moveTo(0, 10 + gy * 40)
    ctx.lineTo(300, 10 + gy * 40)
    ctx.stroke()
  }
  if (curve.length < 2) return
  ctx.strokeStyle = '#16a34a'
  ctx.lineWidth = 2
  ctx.beginPath()
  curve.forEach((p, i) => {
    const x = 10 + (i / (curve.length - 1)) * 280
    const y = 170 - p.acc * 150
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.stroke()
  ctx.fillStyle = '#78716c'
  ctx.font = '11px sans-serif'
  ctx.fillText('SVM 训练集准确率（随轮数）', 10, 14)
  ctx.fillText(`最终 ${(curve[curve.length - 1].acc * 100).toFixed(0)}%`, 220, 14)
}

function drawBowTestGrid() {
  const cv = bowTestCv.value
  if (!cv || bowTestCorrect.value.length === 0) return
  const cell = 56
  const gap = 6
  cv.width = 4 * (cell + gap) + gap
  cv.height = 6 * (cell + gap) + gap
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fafaf9'
  ctx.fillRect(0, 0, cv.width, cv.height)
  let idx = 0
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 4; c++) {
      const x = gap + c * (cell + gap)
      const y = gap + r * (cell + gap)
      const ok = bowTestCorrect.value[idx]
      idx++
      ctx.fillStyle = ok ? '#16a34a' : '#dc2626'
      ctx.fillRect(x - 3, y - 3, cell + 6, cell + 6)
      const tmp = document.createElement('canvas')
      tmp.width = 64
      tmp.height = 64
      tmp.getContext('2d')!.putImageData(bowCells[r * 12 + 8 + c], 0, 0)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(tmp, x, y, cell, cell)
      ctx.fillStyle = ok ? '#16a34a' : '#dc2626'
      ctx.font = 'bold 10px sans-serif'
      ctx.fillText(ok ? '✓' : '✗', x + 3, y + 12)
    }
  }
}

/** 选中一个样本（默认测试集）并预测 */
function selectBowSample(r: number, c: number) {
  bowSelRow.value = r
  bowSelCol.value = c
  bowSelIsTest.value = c >= BOW_TRAIN
  if (!bowSvm || !bowKmeans || bowHists.length === 0) return
  const hist = bowHists[r * 12 + c]
  bowPredClass.value = predictSvm(bowSvm, hist)
  bowPredProbs.value = softmax(svmScores(bowSvm, hist))
  drawBowHist()
  drawBowProbs()
}

function drawBowHist() {
  const cv = bowHistCv.value
  if (!cv || !bowKmeans || bowHists.length === 0) return
  const hist = bowHists[bowSelRow.value * 12 + bowSelCol.value]
  const k = hist.length
  cv.width = 300
  cv.height = 170
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 300, 170)
  const max = Math.max(...hist)
  const bw = 280 / k
  for (let i = 0; i < k; i++) {
    const h = (hist[i] / Math.max(max, 1e-9)) * 150
    ctx.fillStyle = '#0ea5e9'
    ctx.fillRect(10 + i * bw, 165 - h, Math.max(1, bw - 0.5), h)
  }
  ctx.fillStyle = '#78716c'
  ctx.font = '11px sans-serif'
  ctx.fillText(`词袋直方图（${k} 个视觉单词的词频，L1 归一化）`, 10, 14)
}

function drawBowProbs() {
  const cv = bowProbsCv.value
  if (!cv || !bowPredProbs.value) return
  const probs = bowPredProbs.value
  cv.width = 300
  cv.height = 170
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 300, 170)
  const bw = 40
  probs.forEach((p, i) => {
    const h = p * 120
    const x = 20 + i * (bw + 8)
    ctx.fillStyle = i === bowPredClass.value ? '#16a34a' : '#cbd5e1'
    ctx.fillRect(x, 155 - h, bw, h)
    ctx.fillStyle = '#44403c'
    ctx.font = '11px sans-serif'
    ctx.fillText(BOW_CLASSES[i], x - 2, 168)
    ctx.fillText((p * 100).toFixed(0) + '%', x + 2, 150 - h - 2)
  })
}

async function runBowPipeline() {
  if (bowBusy.value) return
  if (bowCells.length === 0) await loadBowSprite()
  if (bowCells.length === 0) return
  bowBusy.value = true
  bowError.value = ''
  try {
    // 第一步：denseSIFT 特征提取
    bowStage.value = 'features'
    await tick()
    const cellDescs: Float32Array[][] = []
    for (const cell of bowCells) {
      cellDescs.push(denseSiftDescriptors(cell, 16, 8, 8).descriptors)
    }
    bowDescCount.value = cellDescs[0].length
    await nextTick()
    drawBowSift()
    await tick()
    // 第二步：K-Means 视觉词典
    bowStage.value = 'dict'
    const all: Float32Array[] = []
    for (const d of cellDescs) all.push(...d)
    bowKmeans = kmeansCluster(all, bowK.value, 25, 7)
    bowSse.value = bowKmeans.sse
    bowIters.value = bowKmeans.iterations
    await nextTick()
    drawBowDict()
    drawBowSse()
    await tick()
    // 第三步：直方图量化 + SVM 训练
    bowStage.value = 'train'
    bowHists = cellDescs.map((d) => bowHistogram(d, bowKmeans!.centers))
    const trainX: Float32Array[] = []
    const trainY: number[] = []
    for (let i = 0; i < 72; i++) {
      if (i % 12 < BOW_TRAIN) {
        trainX.push(bowHists[i])
        trainY.push(Math.floor(i / 12))
      }
    }
    const curve: { e: number; acc: number }[] = []
    bowSvm = trainLinearSvm(trainX, trainY, 6, 80, 0.4, 3, (e, m) => {
      let ok = 0
      for (let i = 0; i < trainX.length; i++) {
        if (predictSvm(m, trainX[i]) === trainY[i]) ok++
      }
      curve.push({ e: e + 1, acc: ok / trainX.length })
    })
    bowTrainCurve.value = curve
    await nextTick()
    drawBowTrainCurve()
    await tick()
    // 第四步：测试集评估
    bowStage.value = 'test'
    const correct: boolean[] = []
    let ok = 0
    for (let i = 0; i < 72; i++) {
      if (i % 12 >= BOW_TRAIN) {
        const pred = predictSvm(bowSvm, bowHists[i])
        const isOk = pred === Math.floor(i / 12)
        correct.push(isOk)
        if (isOk) ok++
      }
    }
    bowTestCorrect.value = correct
    bowTestTotal.value = correct.length
    bowTestAcc.value = ok / correct.length
    await nextTick()
    drawBowTestGrid()
    bowStage.value = 'ready'
    selectBowSample(0, BOW_TRAIN)
  } catch (e) {
    bowError.value = e instanceof Error ? e.message : '管线运行失败'
  } finally {
    bowBusy.value = false
  }
}

async function onBowUpload(url: string) {
  if (!bowSvm || !bowKmeans) {
    bowError.value = '请先运行词袋管线（需要词典与 SVM 模型）'
    return
  }
  try {
    const img = await loadImage(url)
    const cv = document.createElement('canvas')
    const scale = 64 / Math.max(img.naturalWidth, img.naturalHeight)
    cv.width = Math.max(1, Math.round(img.naturalWidth * scale))
    cv.height = Math.max(1, Math.round(img.naturalHeight * scale))
    ctxOf(cv).drawImage(img, 0, 0, cv.width, cv.height)
    const id = ctxOf(cv).getImageData(0, 0, cv.width, cv.height)
    const descs = denseSiftDescriptors(id, 16, 8, 8).descriptors
    const hist = bowHistogram(descs, bowKmeans.centers)
    bowUploadPred.value = predictSvm(bowSvm, hist)
  } catch (e) {
    bowError.value = e instanceof Error ? e.message : '上传图片处理失败'
  }
}

// ==================== 路线二：LeNet-5 手写识别 ====================

const mnistLoaded = ref(false)
const mnistLoading = ref(false)
const lenetBusy = ref(false)
const lenetTrained = ref(false)
const lenetEpochs = ref(5)
const lenetEpoch = ref(0)
const lenetTotalBatches = ref(0)
const lenetBatch = ref(0)
const lenetLoss = ref(0)
const lenetAcc = ref(0)
const lenetError = ref('')

const lenetCurveCv = ref<HTMLCanvasElement | null>(null)
const mnistGridCv = ref<HTMLCanvasElement | null>(null)
const padCv = ref<HTMLCanvasElement | null>(null)
const padResult = ref<{ digit: number; probs: number[] } | null>(null)

let mnistTrain: { x: Float32Array[]; y: number[] } | null = null
let mnistTest: { x: Float32Array[]; y: number[] } | null = null
let net: LenetNet | null = null
let grads: LenetGrads | null = null
let cache: LenetCache | null = null
let adam: LenetAdam | null = null
let lenetStopFlag = false
const lenetLossCurve: number[] = []
const lenetAccCurve: { e: number; acc: number }[] = []
let padDrawing = false

function parseMnist(buf: Uint8Array): { x: Float32Array[]; y: number[] } {
  const count = Math.floor(buf.length / 785)
  const x: Float32Array[] = []
  const y: number[] = []
  for (let i = 0; i < count; i++) {
    const v = new Float32Array(784)
    for (let p = 0; p < 784; p++) v[p] = buf[i * 785 + p] / 255
    x.push(v)
    y.push(buf[i * 785 + 784])
  }
  return { x, y }
}

async function loadMnist() {
  if (mnistLoaded.value) return
  mnistLoading.value = true
  lenetError.value = ''
  try {
    const [tr, te] = await Promise.all([
      fetch(BASE + 'mnist_train.bin').then((r) => r.arrayBuffer()),
      fetch(BASE + 'mnist_test.bin').then((r) => r.arrayBuffer()),
    ])
    mnistTrain = parseMnist(new Uint8Array(tr))
    mnistTest = parseMnist(new Uint8Array(te))
    mnistLoaded.value = true
    await nextTick()
    drawMnistGrid()
  } catch (e) {
    lenetError.value = e instanceof Error ? e.message : 'MNIST 数据加载失败'
  } finally {
    mnistLoading.value = false
  }
}

function resetLenet() {
  net = createLenet(42)
  grads = createLenetGrads()
  cache = createLenetCache()
  adam = createAdamState(net)
  lenetTrained.value = false
  lenetEpoch.value = 0
  lenetBatch.value = 0
  lenetLoss.value = 0
  lenetAcc.value = 0
  lenetLossCurve.length = 0
  lenetAccCurve.length = 0
  padResult.value = null
}

function drawMnistGrid() {
  const cv = mnistGridCv.value
  if (!cv || !mnistTest) return
  const cell = 40
  cv.width = 10 * cell
  cv.height = 10 * cell
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#1c1917'
  ctx.fillRect(0, 0, cv.width, cv.height)
  for (let i = 0; i < 100; i++) {
    const x0 = (i % 10) * cell
    const y0 = Math.floor(i / 10) * cell
    const img = mnistTest.x[i]
    for (let y = 0; y < 28; y++) {
      for (let x = 0; x < 28; x++) {
        const v = Math.round(img[y * 28 + x] * 255)
        ctx.fillStyle = `rgb(${v},${v},${v})`
        ctx.fillRect(x0 + 6 + x, y0 + 6 + y, 1, 1)
      }
    }
  }
}

function drawLenetCurve() {
  const cv = lenetCurveCv.value
  if (!cv) return
  cv.width = 620
  cv.height = 240
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 620, 240)
  ctx.strokeStyle = '#e7e5e4'
  ctx.lineWidth = 1
  for (let gy = 0; gy <= 5; gy++) {
    ctx.beginPath()
    ctx.moveTo(0, 20 + gy * 40)
    ctx.lineTo(620, 20 + gy * 40)
    ctx.stroke()
  }
  ctx.fillStyle = '#78716c'
  ctx.font = '11px sans-serif'
  ctx.fillText('横轴：训练批次（左轴：交叉熵损失 / 右轴：测试准确率）', 10, 14)
  // 损失曲线
  if (lenetLossCurve.length > 1) {
    ctx.strokeStyle = '#f59e0b'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    const maxL = Math.max(2.6, ...lenetLossCurve)
    lenetLossCurve.forEach((v, i) => {
      const x = (i / Math.max(lenetLossCurve.length - 1, 1)) * 600 + 10
      const y = 220 - (v / maxL) * 180
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.stroke()
  }
  // 准确率曲线
  if (lenetAccCurve.length > 0) {
    ctx.strokeStyle = '#16a34a'
    ctx.lineWidth = 2
    ctx.beginPath()
    lenetAccCurve.forEach((p, i) => {
      const x = ((p.e - 0.5) / lenetEpochs.value) * 580 + 20
      const y = 220 - p.acc * 180
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.stroke()
    ctx.fillStyle = '#16a34a'
    lenetAccCurve.forEach((p) => {
      const x = ((p.e - 0.5) / lenetEpochs.value) * 580 + 22
      const y = 220 - p.acc * 180 - 4
      ctx.fillText(`${(p.acc * 100).toFixed(0)}%`, x, y)
    })
  }
}

async function trainLenet() {
  if (lenetBusy.value) {
    lenetStopFlag = true
    return
  }
  await loadMnist()
  if (!mnistTrain || !mnistTest) return
  if (!net || !grads || !cache || !adam || lenetEpoch.value >= lenetEpochs.value) resetLenet()
  lenetBusy.value = true
  lenetStopFlag = false
  lenetError.value = ''
  const train = mnistTrain
  const test = mnistTest
  const order = train.x.map((_, i) => i)
  let seed = 20261206
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const totalBatches = Math.ceil(order.length / 16)
  lenetTotalBatches.value = totalBatches
  try {
    for (let e = 0; e < lenetEpochs.value; e++) {
      lenetEpoch.value = e + 1
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        const t = order[i]
        order[i] = order[j]
        order[j] = t
      }
      for (let b0 = 0; b0 < order.length; b0 += 16) {
        if (lenetStopFlag) return
        lenetZeroGrads(grads!)
        let bl = 0
        for (let bi = 0; bi < 16 && b0 + bi < order.length; bi++) {
          const idx = order[b0 + bi]
          lenetForward(net!, cache!, train.x[idx])
          bl += lenetBackward(net!, cache!, train.y[idx], grads!)
        }
        lenetAdamUpdate(net!, grads!, adam!, 0.003)
        const avgLoss = bl / 16
        lenetBatch.value++
        lenetLoss.value = avgLoss
        lenetLossCurve.push(avgLoss)
        if (lenetBatch.value % 3 === 0) {
          drawLenetCurve()
          await tick()
        }
      }
      const ev = lenetEvaluate(net!, test.x, test.y)
      lenetAcc.value = ev.acc
      lenetAccCurve.push({ e: e + 1, acc: ev.acc })
      drawLenetCurve()
      await tick()
    }
    lenetTrained.value = true
  } catch (err) {
    lenetError.value = err instanceof Error ? err.message : '训练失败'
  } finally {
    lenetBusy.value = false
    drawLenetCurve()
  }
}

// ---- 手写板 ----

function padPos(e: PointerEvent): [number, number] {
  const c = padCv.value
  if (!c) return [0, 0]
  const r = c.getBoundingClientRect()
  return [e.clientX - r.left, e.clientY - r.top]
}

function padDown(e: PointerEvent) {
  padDrawing = true
  const c = padCv.value
  if (!c) return
  c.setPointerCapture(e.pointerId)
  const [x, y] = padPos(e)
  const ctx = ctxOf(c)
  ctx.strokeStyle = '#111111'
  ctx.lineWidth = 18
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(x, y)
}

function padMove(e: PointerEvent) {
  if (!padDrawing) return
  const c = padCv.value
  if (!c) return
  const [x, y] = padPos(e)
  const ctx = ctxOf(c)
  ctx.lineTo(x, y)
  ctx.stroke()
}

function padUp() {
  padDrawing = false
}

function clearPad() {
  const c = padCv.value
  if (!c) return
  const ctx = ctxOf(c)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  padResult.value = null
}

function recognizeDigit() {
  const c = padCv.value
  if (!c || !net) {
    padResult.value = { digit: -1, probs: [] }
    return
  }
  const ctx = ctxOf(c)
  const raw = ctx.getImageData(0, 0, 280, 280)
  // 下采样到 28×28（10×10 块平均）并反色（黑字白底 → 黑底白字）
  const small = new Float32Array(784)
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      let s = 0
      for (let dy = 0; dy < 10; dy++) {
        for (let dx = 0; dx < 10; dx++) {
          s += raw.data[((y * 10 + dy) * 280 + x * 10 + dx) * 4]
        }
      }
      small[y * 28 + x] = 1 - s / (100 * 255)
    }
  }
  // 外接框 + 居中（MNIST 标准预处理：保持宽高比缩放到 20×20 内并居中）
  let minX = 27
  let maxX = 0
  let minY = 27
  let maxY = 0
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      if (small[y * 28 + x] > 0.15) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  const centered = new Float32Array(784)
  if (maxX < minX) {
    // 空白画板
    padResult.value = { digit: -1, probs: [] }
    return
  }
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  const scale = Math.min(20 / bw, 20 / bh)
  const offX = Math.round((28 - bw * scale) / 2)
  const offY = Math.round((28 - bh * scale) / 2)
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      const sx = Math.floor((x - minX) * scale + offX)
      const sy = Math.floor((y - minY) * scale + offY)
      if (sx >= 0 && sx < 28 && sy >= 0 && sy < 28) {
        centered[sy * 28 + sx] = Math.max(centered[sy * 28 + sx], small[y * 28 + x])
      }
    }
  }
  const probs = lenetPredict(net, centered)
  const order = Array.from({ length: 10 }, (_, i) => i).sort((a, b) => probs[b] - probs[a])
  padResult.value = { digit: order[0], probs: order.slice(0, 3).map((i) => probs[i]) }
}

// ==================== 路线三：ResNet18 推理 + CAM ====================

type ResnetStatus = 'none' | 'loading' | 'ready' | 'running'
const resnetStatus = ref<ResnetStatus>('none')
const resnetProgress = ref(0)
const resnetError = ref('')
const resnetSourceName = ref('')
const resnetResult = ref<ResnetResult | null>(null)
const resnetCamCv = ref<HTMLCanvasElement | null>(null)

let resnetSession: ResnetSession | null = null

const resnetSamples = [
  { id: 'bear', name: '棕熊', url: BASE + 'resnet_bear.jpg' },
  { id: 'tiger', name: '幼虎', url: BASE + 'resnet_tiger.jpg' },
  { id: 'dog', name: '拉布拉多犬', url: BASE + 'resnet_dog.jpg' },
  { id: 'truck', name: '旧卡车', url: BASE + 'resnet_truck.jpg' },
  { id: 'leopard', name: '豹', url: BASE + 'resnet_leopard.jpg' },
  { id: 'lion', name: '狮子', url: BASE + 'resnet_lion.jpg' },
]

async function loadResnetModel(): Promise<boolean> {
  if (resnetSession) return true
  resnetStatus.value = 'loading'
  resnetError.value = ''
  resnetProgress.value = 0
  try {
    resnetSession = await createResnetSession((f) => {
      resnetProgress.value = f
    })
    resnetStatus.value = 'ready'
    return true
  } catch (e) {
    resnetStatus.value = 'none'
    resnetError.value = e instanceof Error ? e.message : '模型加载失败'
    return false
  }
}

async function runResnet(url: string, name: string) {
  if (resnetStatus.value === 'running') return
  resnetError.value = ''
  resnetSourceName.value = name
  resnetResult.value = null
  if (!(await loadResnetModel())) return
  resnetStatus.value = 'running'
  try {
    const r = await classifyResnet(resnetSession!, url)
    resnetResult.value = r
    await nextTick()
    const img = await loadImage(url)
    const cv = resnetCamCv.value
    if (cv) {
      cv.width = 224
      cv.height = 224
      const ctx = ctxOf(cv)
      const sw = img.naturalWidth
      const sh = img.naturalHeight
      const s = Math.max(224 / sw, 224 / sh)
      const dw = sw * s
      const dh = sh * s
      ctx.drawImage(img, (224 - dw) / 2, (224 - dh) / 2, dw, dh)
      const hc = document.createElement('canvas')
      hc.width = 224
      hc.height = 224
      hc.getContext('2d')!.putImageData(r.cam, 0, 0)
      ctx.globalAlpha = 0.62
      ctx.drawImage(hc, 0, 0)
      ctx.globalAlpha = 1
    }
  } catch (e) {
    resnetError.value = e instanceof Error ? e.message : '推理失败'
  } finally {
    resnetStatus.value = 'ready'
  }
}

// ==================== 代码展示片段 ====================

const bowCode = `// denseSIFT：patch 内 4×4 格 × 8 方向梯度直方图（128 维）
const desc = new Float32Array(16 * bins)
for (let py = 0; py < patch; py++) {
  for (let px = 0; px < patch; px++) {
    const m = Math.hypot(gx[p], gy[p])
    const theta = Math.atan2(gy[p], gx[p])   // 映射到 [0, 2π)
    const b = Math.floor(theta / (2 * Math.PI / bins))
    desc[(Math.floor(py / 4) * 4 + Math.floor(px / 4)) * bins + b] += m
  }
}
// L2 归一化 → 0.2 截断 → 再归一化（抗光照）

// K-Means：分配最近中心 → 更新中心均值 → SSE 收敛
labels[i] = argmin_c ||x_i - μ_c||²
μ_c = (1 / N_c) * Σ_{labels[i]=c} x_i

// 线性 SVM：hinge 损失 + SGD（one-vs-rest）
if (t * (w_c·x + b_c) < 1) { w_c += lr * t * x; b_c += lr * t }`

const lenetCode = `// LeNet-5 前向（valid 卷积 + ReLU + 平均池化）
// conv1: 1×28×28 → 6×24×24
for (let c = 0; c < 6; c++)
  for (let y = 0; y < 24; y++)
    for (let x = 0; x < 24; x++) {
      let s = conv1B[c]
      for (let ky = 0; ky < 5; ky++)
        for (let kx = 0; kx < 5; kx++)
          s += input[(y+ky)*28 + x+kx] * conv1W[c*25 + ky*5 + kx]
      c1Out[(c*24+y)*24+x] = s > 0 ? s : 0   // ReLU
    }

// 反向传播：交叉熵 dL/dlogits = probs - onehot
// 卷积层梯度 = 输出梯度与输入的相关；ReLU 掩码按 out>0 回传
// 优化：Adam（一阶/二阶矩 + 偏差修正）`

const resnetCode = `// ResNet18 推理（onnxruntime-web，wasm 后端）
const session = await ort.InferenceSession.create(modelBuf)
const outs = await session.run(feeds, [outputName, lastConvName])
const logits = outs[outputName].data        // [1, 1000]
const lastConv = outs[lastConvName].data    // [1, 512, 7, 7] 最后一层卷积特征

// CAM：GAP 结构下类别分数 = FC 权重 · GAP(特征图)
// score_c = Σ_k w_c,k · (1/49)Σ_p A_k[p]  ⇒  类激活图即 Σ_k w_c,k · A_k
for (let k = 0; k < 512; k++) {
  const wk = fcW[c * 512 + k]
  for (let p = 0; p < 49; p++) cam7[p] += wk * lastConv[k * 49 + p]
}
// 归一化 → 双线性上采样 7×7 → 224×224 → 伪彩色叠加`

// ==================== 生命周期 ====================

onBeforeUnmount(() => {
  lenetStopFlag = true
})
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ============ 演示 ============ -->
    <template #demo>
      <div class="space-y-4">
        <!-- 子算法切换 -->
        <div class="card flex flex-wrap items-center gap-2 p-3">
          <span class="mr-1 text-xs font-medium text-stone-500">选择子算法：</span>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'bow' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="subTab = 'bow'"
          >
            词袋模型（传统）
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'lenet' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="subTab = 'lenet'"
          >
            LeNet-5 手写识别
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'resnet' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="subTab = 'resnet'"
          >
            ResNet18 + CAM
          </button>
        </div>

        <!-- ===== 词袋模型 ===== -->
        <div v-if="subTab === 'bow'" class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-end gap-4">
              <div class="w-40">
                <ParamSlider v-model="bowK" label="词典大小 K（视觉单词数）" :min="24" :max="96" :step="8" />
              </div>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="bowBusy"
                @click="runBowPipeline"
              >
                {{ bowBusy ? '运行中…' : '运行完整管线' }}
              </button>
              <p v-if="bowError" class="text-xs text-red-500">{{ bowError }}</p>
              <p v-if="bowSpriteError" class="text-xs text-red-500">{{ bowSpriteError }}</p>
            </div>
            <!-- 四步进度 -->
            <div class="flex flex-wrap gap-2 text-xs">
              <span
                v-for="(s, i) in bowStageList"
                :key="s"
                class="chip"
                :class="bowStage === s ? 'bg-brand-600 text-white' : bowStage === 'ready' || stageDone(s) ? 'bg-emerald-50 text-emerald-600' : 'bg-stone-100 text-stone-400'"
              >
                {{ i + 1 }}. {{ bowStageNames[i] }}
              </span>
            </div>
            <img
              v-if="bowSprite"
              :src="BASE + 'bow_textures.png'"
              alt="纹理数据集"
              class="max-w-md rounded ring-1 ring-stone-200"
            />
            <p class="text-xs text-stone-500">
              数据集：6 类纹理 × 12 张（64×64），每类前 8 张训练、后 4 张测试；行序：竖条纹 / 横条纹 / 棋盘格 / 圆点 / 斜纹 / 砖纹
            </p>
          </div>

          <div class="grid gap-4 md:grid-cols-2">
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">① denseSIFT 特征提取</h3>
              <canvas ref="bowSiftCv" class="mx-auto rounded ring-1 ring-stone-200" width="256" height="256" />
              <p class="mt-2 text-center text-xs text-stone-500">
                16×16 网格 patch、步长 8，每图 {{ bowDescCount || '—' }} 个 128 维描述子（红框：patch，红点：采样中心）
              </p>
            </div>
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">② K-Means 视觉词典</h3>
              <canvas ref="bowDictCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="mt-2 text-center text-xs text-stone-500">
                每个视觉单词 = 聚类中心描述子反演的方向图（{{ bowK }} 个词，迭代 {{ bowIters || '—' }} 轮收敛）
              </p>
            </div>
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">③ 直方图量化 + SVM 训练</h3>
              <canvas ref="bowTrainCv" class="mx-auto rounded ring-1 ring-stone-200" width="300" height="180" />
              <p class="mt-2 text-center text-xs text-stone-500">
                每图统计词频直方图（L1 归一化）作为特征向量，线性 SVM（one-vs-rest，hinge SGD）训练 80 轮
              </p>
            </div>
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">④ 测试集评估</h3>
              <canvas ref="bowTestCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="mt-2 text-center text-xs text-stone-500">
                绿框=预测正确 红框=预测错误；整体准确率
                <span v-if="bowTestCorrect.length > 0" class="font-mono font-semibold text-emerald-600">
                  {{ (bowTestAcc * 100).toFixed(0) }}%（{{ bowTestTotal }} 张）
                </span>
              </p>
            </div>
          </div>

          <div class="card space-y-3 p-4">
            <h3 class="text-sm font-semibold text-ink">单样本预测（词袋直方图 → SVM 打分）</h3>
            <div class="flex flex-wrap items-center gap-3">
              <label class="text-xs text-stone-500">
                行（类别）
                <select v-model.number="bowSelRow" class="ml-1 rounded border border-stone-300 px-2 py-1 text-sm" @change="selectBowSample(bowSelRow, bowSelCol)">
                  <option v-for="(name, i) in BOW_CLASSES" :key="i" :value="i">{{ name }}</option>
                </select>
              </label>
              <label class="text-xs text-stone-500">
                列（样本）
                <select v-model.number="bowSelCol" class="ml-1 rounded border border-stone-300 px-2 py-1 text-sm" @change="selectBowSample(bowSelRow, bowSelCol)">
                  <option v-for="c in 12" :key="c" :value="c - 1">{{ c - 1 >= 8 ? '测试' : '训练' }}样本 {{ (c - 1) % 8 + 1 }}</option>
                </select>
              </label>
              <p v-if="bowPredClass >= 0" class="text-sm">
                预测类别：
                <span class="font-semibold" :class="bowSelIsTest && bowPredClass === bowSelRow ? 'text-emerald-600' : 'text-stone-700'">
                  {{ BOW_CLASSES[bowPredClass] }}
                </span>
                <span v-if="bowSelIsTest" class="ml-2 text-xs" :class="bowPredClass === bowSelRow ? 'text-emerald-600' : 'text-red-500'">
                  {{ bowPredClass === bowSelRow ? '（正确）' : '（错误）' }}
                </span>
              </p>
              <p v-else class="text-xs text-stone-400">先运行管线</p>
            </div>
            <div class="grid gap-4 md:grid-cols-2">
              <div>
                <canvas ref="bowHistCv" class="mx-auto rounded ring-1 ring-stone-200" width="300" height="170" />
              </div>
              <div>
                <canvas ref="bowProbsCv" class="mx-auto rounded ring-1 ring-stone-200" width="300" height="170" />
              </div>
            </div>
            <div class="max-w-xs">
              <ImageUploader @uploaded="onBowUpload" />
              <p v-if="bowUploadPred >= 0" class="mt-2 text-sm">
                上传图片预测：<span class="font-semibold">{{ BOW_CLASSES[bowUploadPred] }}</span>
                <span class="ml-1 text-xs text-stone-400">（提示：模型只学过 6 类纹理，其他内容结果无意义）</span>
              </p>
            </div>
          </div>

          <div class="card p-4">
            <h3 class="mb-2 text-sm font-semibold text-ink">K-Means 收敛曲线（SSE）</h3>
            <canvas ref="bowSseCv" class="mx-auto rounded ring-1 ring-stone-200" width="300" height="180" />
          </div>
        </div>

        <!-- ===== LeNet-5 ===== -->
        <div v-else-if="subTab === 'lenet'" class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-end gap-4">
              <div class="w-44">
                <ParamSlider v-model="lenetEpochs" label="训练轮数（epoch）" :min="1" :max="10" :step="1" />
              </div>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="mnistLoading"
                @click="trainLenet"
              >
                {{ lenetBusy ? '停止训练' : lenetTrained && lenetEpoch < lenetEpochs ? '继续训练' : '开始训练' }}
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-stone-100 px-4 py-2 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-200 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="lenetBusy"
                @click="resetLenet"
              >
                重置网络
              </button>
              <p v-if="mnistLoading" class="text-xs text-stone-500">MNIST 数据加载中…</p>
              <p v-else-if="!mnistLoaded" class="text-xs text-stone-500">训练前将自动载入 MNIST 子集（1000 训练 + 500 测试）</p>
            </div>
            <p v-if="lenetError" class="text-xs text-red-500">{{ lenetError }}</p>
            <div class="flex flex-wrap gap-2 font-mono text-xs">
              <span class="chip bg-stone-100 text-stone-600">epoch {{ lenetEpoch }}/{{ lenetEpochs }}</span>
              <span class="chip bg-stone-100 text-stone-600">批次 {{ lenetBatch }}</span>
              <span class="chip bg-amber-50 text-amber-700">损失 {{ lenetLoss.toFixed(3) }}</span>
              <span v-if="lenetAcc > 0" class="chip bg-emerald-50 text-emerald-700">测试准确率 {{ (lenetAcc * 100).toFixed(1) }}%</span>
            </div>
            <!-- 网络结构示意 -->
            <div class="flex flex-wrap items-stretch gap-1 overflow-x-auto py-2 font-mono text-[11px]">
              <div class="flex min-w-16 flex-col justify-center rounded bg-stone-800 px-2 py-3 text-center text-white">输入<br />28×28</div>
              <div class="flex items-center text-stone-400">→</div>
              <div class="flex flex-col justify-center rounded bg-sky-100 px-2 py-3 text-center text-sky-800">Conv 5×5<br />6 通道<br />24×24</div>
              <div class="flex items-center text-stone-400">→</div>
              <div class="flex flex-col justify-center rounded bg-teal-100 px-2 py-3 text-center text-teal-800">Pool 2×2<br />12×12</div>
              <div class="flex items-center text-stone-400">→</div>
              <div class="flex flex-col justify-center rounded bg-sky-100 px-2 py-3 text-center text-sky-800">Conv 5×5<br />16 通道<br />8×8</div>
              <div class="flex items-center text-stone-400">→</div>
              <div class="flex flex-col justify-center rounded bg-teal-100 px-2 py-3 text-center text-teal-800">Pool 2×2<br />4×4</div>
              <div class="flex items-center text-stone-400">→</div>
              <div class="flex flex-col justify-center rounded bg-violet-100 px-2 py-3 text-center text-violet-800">FC 120</div>
              <div class="flex items-center text-stone-400">→</div>
              <div class="flex flex-col justify-center rounded bg-violet-100 px-2 py-3 text-center text-violet-800">FC 84</div>
              <div class="flex items-center text-stone-400">→</div>
              <div class="flex flex-col justify-center rounded bg-violet-200 px-2 py-3 text-center text-violet-900">FC 10<br />Softmax</div>
            </div>
          </div>

          <div class="grid gap-4 md:grid-cols-2">
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">训练损失 / 测试准确率曲线</h3>
              <canvas ref="lenetCurveCv" class="mx-auto w-full rounded ring-1 ring-stone-200" width="620" height="240" />
            </div>
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">MNIST 测试集样例（100 张）</h3>
              <canvas ref="mnistGridCv" class="mx-auto rounded ring-1 ring-stone-200" width="400" height="400" />
            </div>
          </div>

          <div class="grid gap-4 md:grid-cols-2">
            <div class="card space-y-3 p-4">
              <h3 class="text-sm font-semibold text-ink">手写板（训练完成后识别）</h3>
              <canvas
                ref="padCv"
                class="mx-auto block touch-none rounded-lg ring-1 ring-stone-300"
                width="280"
                height="280"
                @vue:mounted="clearPad"
                @pointerdown="padDown"
                @pointermove="padMove"
                @pointerup="padUp"
                @pointerleave="padUp"
              />
              <div class="flex gap-2">
                <button
                  type="button"
                  class="cursor-pointer rounded-lg bg-stone-100 px-3 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-200"
                  @click="clearPad"
                >
                  清除
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
                  @click="recognizeDigit"
                >
                  识别
                </button>
              </div>
            </div>
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">识别结果（Top-3）</h3>
              <template v-if="padResult">
                <div v-if="padResult.digit < 0" class="text-sm text-stone-500">
                  请先画一个数字，或检查网络是否已训练
                </div>
                <div v-else class="space-y-2">
                  <div class="flex items-center gap-3">
                    <span class="text-5xl font-bold text-brand-700">{{ padResult.digit }}</span>
                    <span class="text-xs text-stone-500">（手写板 → 28×28 居中归一化 → LeNet 前向）</span>
                  </div>
                  <div v-for="(p, i) in padResult.probs" :key="i" class="space-y-0.5">
                    <div class="flex justify-between text-xs text-stone-600">
                      <span>候选 {{ i + 1 }}</span>
                      <span class="font-mono">{{ (p * 100).toFixed(1) }}%</span>
                    </div>
                    <div class="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                      <div class="h-full rounded-full bg-brand-500" :style="'width: ' + p * 100 + '%'" />
                    </div>
                  </div>
                </div>
              </template>
              <p v-else class="text-xs text-stone-400">尚未识别</p>
            </div>
          </div>
        </div>

        <!-- ===== ResNet18 + CAM ===== -->
        <div v-else class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-3">
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="resnetStatus === 'loading' || resnetStatus === 'running'"
                @click="loadResnetModel"
              >
                {{ resnetStatus === 'loading' ? '模型下载中…' : resnetSession ? '模型已就绪' : '加载模型（约 47MB）' }}
              </button>
              <span class="font-mono text-xs text-stone-500">
                {{ resnetStatus === 'none' ? '未加载' : resnetStatus === 'loading' ? '下载 ' + (resnetProgress * 100).toFixed(0) + '%' : resnetStatus === 'running' ? '推理中…' : '就绪' }}
              </span>
            </div>
            <div v-if="resnetStatus === 'loading'" class="h-2 w-full overflow-hidden rounded-full bg-stone-100">
              <div class="h-full rounded-full bg-brand-500 transition-all" :style="'width: ' + resnetProgress * 100 + '%'" />
            </div>
            <p v-if="resnetError" class="text-xs text-red-500">{{ resnetError }}</p>
            <div>
              <p class="mb-2 text-xs text-stone-500">样例图片（ImageNet 风格照片）：</p>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="s in resnetSamples"
                  :key="s.id"
                  type="button"
                  class="cursor-pointer overflow-hidden rounded-lg ring-2 transition-all"
                  :class="resnetSourceName === s.name ? 'ring-brand-500' : 'ring-stone-200 hover:ring-brand-300'"
                  @click="runResnet(s.url, s.name)"
                >
                  <img :src="s.url" :alt="s.name" class="h-20 w-20 object-cover" />
                  <span class="block bg-white py-0.5 text-center text-[11px] text-stone-600">{{ s.name }}</span>
                </button>
              </div>
            </div>
            <div class="max-w-xs">
              <p class="mb-1 text-xs text-stone-500">或上传自己的图片（提示：模型认识 1000 类 ImageNet 物体/动物）：</p>
              <ImageUploader @uploaded="(url) => runResnet(url, '自定义图片')" />
            </div>
          </div>

          <div v-if="resnetResult" class="grid gap-4 md:grid-cols-2">
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">原图 + CAM 热力图叠加（依据区域）</h3>
              <canvas ref="resnetCamCv" class="mx-auto rounded ring-1 ring-stone-200" width="224" height="224" />
              <p class="mt-2 text-center text-xs text-stone-500">
                热区 = 模型做判断最依赖的图像区域（红色高/蓝色低）
              </p>
            </div>
            <div class="card p-4">
              <h3 class="mb-2 text-sm font-semibold text-ink">Top-5 预测</h3>
              <ul class="space-y-2">
                <li v-for="(t, i) in resnetResult.top5" :key="t.classId" class="space-y-0.5">
                  <div class="flex justify-between text-sm" :class="i === 0 ? 'font-semibold text-ink' : 'text-stone-600'">
                    <span>{{ i + 1 }}. {{ t.name }}</span>
                    <span class="font-mono text-xs">{{ (t.prob * 100).toFixed(1) }}%</span>
                  </div>
                  <div class="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                    <div
                      class="h-full rounded-full"
                      :class="i === 0 ? 'bg-brand-600' : 'bg-stone-300'"
                      :style="'width: ' + Math.max(t.prob * 100, 1) + '%'"
                    />
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ============ 过程 ============ -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">路线一 · 词袋模型（BoW，课件 ch3.2）</h2>
          <ol class="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-stone-600">
            <li>
              <b>特征提取</b>：把图像切分成规则网格（16×16 patch、步长 8），每个 patch 统计 4×4 空间格 × 8 方向的梯度直方图（SIFT 描述子，128 维），整张图得到一组"局部外观"描述子。
            </li>
            <li>
              <b>构造视觉词典</b>：把所有训练图描述子混在一起做 K-Means 聚类，K 个簇中心就是 K 个"视觉单词"——它们代表数据中最常出现的纹理模式（演示中的词典图即为各单词的反演）。
            </li>
            <li>
              <b>直方图量化</b>：把每张图的每个描述子指派给最近的视觉单词，统计词频直方图（L1 归一化）。图像由此变成与内容顺序无关的定长向量——"一袋单词"。
            </li>
            <li>
              <b>分类</b>：以直方图为特征训练分类器（演示用线性 SVM，课件 ch1.6 亦介绍了 LBP 直方图 + 近邻分类的同构思路），测试时对新图走同一管线取直方图分类。
            </li>
          </ol>
          <div class="mt-4 grid gap-3 md:grid-cols-2">
            <figure>
              <img :src="BASE + 'kmeans_baby.png'" alt="K-Means 聚类示例" class="w-full rounded ring-1 ring-stone-200" />
              <figcaption class="mt-1 text-center text-xs text-stone-500">
                课件图：K-Means 聚类（婴儿图按颜色聚类，词典构造与之同源——聚类中心即"单词"）
              </figcaption>
            </figure>
            <figure>
              <img :src="BASE + 'lfw_grid.png'" alt="带标签数据集" class="w-full rounded ring-1 ring-stone-200" />
              <figcaption class="mt-1 text-center text-xs text-stone-500">
                课件图：带类别标签的数据集（LFW 人脸库示例）——监督分类以"图像 + 标签"对为基础
              </figcaption>
            </figure>
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">路线二 · LeNet-5 卷积神经网络（课件 ch3 深度学习部分）</h2>
          <p class="mb-2 text-sm leading-relaxed text-stone-600">
            LeNet-5（LeCun 1998）是首个成功商用的卷积神经网络：<b>卷积层</b>用 5×5 可学习滤波器扫描图像提取局部特征（权重共享带来平移不变性），
            <b>池化层</b>下采样压缩特征图，<b>全连接层</b>做高层语义组合，最后 Softmax 输出 10 类概率。
            本演示在浏览器内用反向传播 + Adam 优化器真实训练（约 1000 张 MNIST 子集），所有参数与梯度都在你的浏览器里计算。
          </p>
          <ul class="list-disc space-y-1 pl-5 text-sm text-stone-600">
            <li>输入 28×28 → Conv 5×5×6（24×24）→ AvgPool 2×2（12×12）→ Conv 5×5×16（8×8）→ AvgPool 2×2（4×4）→ FC 120 → FC 84 → FC 10</li>
            <li>损失函数：交叉熵；优化器：Adam（lr=0.003，batch=16）；每 epoch 后在 500 张测试集上评估准确率</li>
            <li>原版用 tanh 激活与带权池化，此处改用 ReLU + 平均池化（训练更稳定），骨架不变</li>
          </ul>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">路线三 · ResNet18 残差网络与类激活热力图</h2>
          <p class="mb-2 text-sm leading-relaxed text-stone-600">
            深层网络直接堆叠会出现<b>退化</b>（层数越深误差反而越大）。ResNet 引入<b>残差连接</b>（y = F(x) + x），
            让网络只需学习"残差"，最差也能退化为恒等映射，从而把网络加深到 18/34/50/152 层而不退化。
            本演示用 onnxruntime-web（wasm）在浏览器内运行预训练 ResNet18（ImageNet 1000 类）。
          </p>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            <b>类激活热力图（CAM）</b>回答"模型凭什么这么判断"：ResNet18 末端是 全局平均池化 → 全连接，
            因此类别分数 score_c = Σ_k w_c,k · GAP(A_k)，把 FC 权重原样搬到最后一层卷积特征图 A_k 上加权求和，
            就得到一张 7×7 的类激活图，上采样后叠加原图即可定位判断依据区域（GAP 结构下 CAM 与 Grad-CAM 精确等价）。
          </p>
          <figure>
            <img :src="BASE + 'pdf_1.p_10_90.png'" alt="视觉识别挑战" class="mx-auto max-w-2xl rounded ring-1 ring-stone-200" />
            <figcaption class="mt-1 text-center text-xs text-stone-500">
              课件图：图像分类面对的挑战——光照/视角/尺度/类内变化、杂乱背景与遮挡
            </figcaption>
          </figure>
        </div>
      </div>
    </template>

    <!-- ============ 数据与代码 ============ -->
    <template #code>
      <div class="space-y-4">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">词袋模型核心代码</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ bowCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">LeNet-5 前向/反向核心代码</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ lenetCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">ResNet18 推理与 CAM 核心代码</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ resnetCode }}</pre>
        </div>
      </div>
    </template>
  </AlgorithmPage>
</template>
