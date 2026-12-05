<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import DataSetPicker, { type DataSetItem } from '@/components/DataSetPicker.vue'
import ImageUploader from '@/components/ImageUploader.vue'
import HistogramChart from '@/components/HistogramChart.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  loadImage,
  imageToImageData,
  toGrayscale,
  splitChannels,
  rgbToHsv,
  computeHistogram,
  pixelAt,
  rgbToHsvSingle,
  putImageDataToCanvas,
  type HistogramChannel,
} from '@/lib/image'

const meta = getAlgorithm('image-representation')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

const datasetItems: DataSetItem[] = [
  { id: 'rainbow', name: '彩虹色带', url: BASE + 'gen_rainbow.png', note: '通道特征明显', builtin: true },
  { id: 'hsv', name: 'HSV 渐变', url: BASE + 'gen_hsv_gradient.png', note: '色相/明度渐变', builtin: true },
  { id: 'rgb', name: 'RGB 渐变', url: BASE + 'gen_rgb_gradient.png', note: '三通道独立渐变', builtin: true },
  { id: 'wheel', name: '色相环', url: BASE + 'gen_hue_wheel.png', note: 'H 平面演示', builtin: true },
  { id: 'airport', name: '真实照片·候机大厅', url: BASE + 'scene_airport.png', note: '课件实拍图', builtin: true },
]

const modes = [
  { id: 'original', label: '原图' },
  { id: 'gray', label: '灰度' },
  { id: 'r', label: 'R 通道' },
  { id: 'g', label: 'G 通道' },
  { id: 'b', label: 'B 通道' },
  { id: 'h', label: 'H 平面' },
  { id: 's', label: 'S 平面' },
  { id: 'v', label: 'V 平面' },
] as const
type ModeId = (typeof modes)[number]['id']

const selected = ref('rainbow')
const mode = ref<ModeId>('original')
const loading = ref(false)
const errorMsg = ref('')
const srcData = ref<ImageData | null>(null)
const hover = ref<{
  x: number
  y: number
  rgb: [number, number, number]
  hsv: [number, number, number]
  gray: number
} | null>(null)

const mainCanvas = ref<HTMLCanvasElement | null>(null)

async function loadFromUrl(url: string) {
  loading.value = true
  errorMsg.value = ''
  hover.value = null
  try {
    const img = await loadImage(url)
    srcData.value = imageToImageData(img, 1024)
  } catch (e) {
    errorMsg.value = e instanceof Error ? e.message : '图片加载失败'
  } finally {
    loading.value = false
  }
}

function onSelect(item: DataSetItem) {
  if (item.url) loadFromUrl(item.url)
}

function onUpload(url: string) {
  loadFromUrl(url)
}

// ---------- 派生数据（computed 自动缓存，切换模式不重复计算） ----------
const grayData = computed(() => (srcData.value ? toGrayscale(srcData.value) : null))
const channels = computed(() => (srcData.value ? splitChannels(srcData.value) : null))
const hsvPlanes = computed(() => (srcData.value ? rgbToHsv(srcData.value) : null))

const displayData = computed<ImageData | null>(() => {
  if (!srcData.value) return null
  switch (mode.value) {
    case 'original':
      return srcData.value
    case 'gray':
      return grayData.value
    case 'r':
      return channels.value!.r
    case 'g':
      return channels.value!.g
    case 'b':
      return channels.value!.b
    case 'h':
      return hsvPlanes.value!.h
    case 's':
      return hsvPlanes.value!.s
    case 'v':
      return hsvPlanes.value!.v
  }
})

const histogram = computed<number[]>(() => {
  if (!srcData.value) return new Array<number>(256).fill(0)
  if (mode.value === 'r' || mode.value === 'g' || mode.value === 'b') {
    return computeHistogram(srcData.value, mode.value as HistogramChannel)
  }
  // 灰度、H/S/V 平面：统计当前显示图像的灰度直方图
  return computeHistogram(displayData.value!, 'gray')
})

const histogramTitle = computed(() => {
  if (mode.value === 'r') return 'R 通道直方图'
  if (mode.value === 'g') return 'G 通道直方图'
  if (mode.value === 'b') return 'B 通道直方图'
  if (mode.value === 'h') return 'H 平面直方图（色相 0-255 映射）'
  if (mode.value === 's') return 'S 平面直方图（饱和度 0-255 映射）'
  if (mode.value === 'v') return 'V 平面直方图（明度 0-255 映射）'
  return '灰度直方图'
})

const modeHint = computed(() => {
  const hints: Record<ModeId, string> = {
    original: '彩色图像：每像素由 R、G、B 三个分量叠加而成',
    gray: '灰度化：Gray = 0.299R + 0.587G + 0.114B',
    r: 'R 通道：只保留红色分量（以灰度显示，亮处表示红色分量强）',
    g: 'G 通道：只保留绿色分量（亮处表示绿色分量强）',
    b: 'B 通道：只保留蓝色分量（亮处表示蓝色分量强）',
    h: 'H 平面：色相 Hue，0-360° 映射到 0-255（同色显示相近灰度）',
    s: 'S 平面：饱和度 Saturation，0-1 映射到 0-255（亮处颜色更鲜艳）',
    v: 'V 平面：明度 Value，0-1 映射到 0-255（亮处更亮）',
  }
  return hints[mode.value]
})

// ---------- 画布绘制与像素探针 ----------
watch(
  [displayData, mainCanvas],
  () => {
    if (displayData.value && mainCanvas.value) {
      putImageDataToCanvas(mainCanvas.value, displayData.value)
    }
  },
  { immediate: true },
)

function onMouseMove(e: MouseEvent) {
  if (!srcData.value || !mainCanvas.value) return
  const rect = mainCanvas.value.getBoundingClientRect()
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * srcData.value.width)
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * srcData.value.height)
  if (x < 0 || y < 0 || x >= srcData.value.width || y >= srcData.value.height) {
    hover.value = null
    return
  }
  const rgb = pixelAt(srcData.value, x, y)
  const hsv = rgbToHsvSingle(rgb[0], rgb[1], rgb[2])
  hover.value = {
    x,
    y,
    rgb,
    hsv,
    gray: Math.round(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]),
  }
}

// ---------- 过程 Tab：取图中心像素做转换计算示例 ----------
const samplePixel = computed(() => {
  const d = srcData.value
  if (!d) return null
  const x = Math.floor(d.width / 2)
  const y = Math.floor(d.height / 2)
  const rgb = pixelAt(d, x, y)
  const hsv = rgbToHsvSingle(rgb[0], rgb[1], rgb[2])
  const gray = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
  return {
    x,
    y,
    r: rgb[0],
    g: rgb[1],
    b: rgb[2],
    h: hsv[0],
    s: hsv[1],
    v: hsv[2],
    gray: Math.round(gray),
    grayFormula: `0.299×${rgb[0]} + 0.587×${rgb[1]} + 0.114×${rgb[2]} = ${gray.toFixed(1)}`,
  }
})

// 初始加载默认数据集
loadFromUrl(datasetItems[0].url!)
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ================= 演示 Tab ================= -->
    <template #demo>
      <div class="grid gap-5 xl:grid-cols-[320px_1fr]">
        <!-- 左侧控制面板 -->
        <div class="space-y-5">
          <div class="card p-4">
            <DataSetPicker
              :items="datasetItems"
              :model-value="selected"
              @update:model-value="selected = $event"
              @select="onSelect"
            />
          </div>
          <div class="card p-4">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              本地上传
            </h3>
            <ImageUploader @uploaded="onUpload" />
          </div>
          <div class="card p-4">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              显示模式
            </h3>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="m in modes"
                :key="m.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  mode === m.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="mode = m.id"
              >
                {{ m.label }}
              </button>
            </div>
            <p class="mt-2.5 text-xs leading-relaxed text-stone-500">{{ modeHint }}</p>
          </div>
        </div>

        <!-- 右侧显示区 -->
        <div class="space-y-4">
          <div class="card p-4">
            <div class="relative overflow-hidden rounded-lg bg-stone-100">
              <div v-if="loading" class="flex h-64 items-center justify-center text-sm text-stone-400">
                加载中…
              </div>
              <div
                v-else-if="errorMsg"
                class="flex h-64 items-center justify-center px-4 text-center text-sm text-rose-500"
              >
                {{ errorMsg }}
              </div>
              <canvas
                ref="mainCanvas"
                v-show="displayData"
                class="block max-h-[480px] w-full cursor-crosshair object-contain"
                @mousemove="onMouseMove"
                @mouseleave="hover = null"
              />
              <!-- 像素探针浮层 -->
              <div
                v-if="hover"
                class="pointer-events-none absolute right-2 top-2 rounded-md bg-black/75 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-white"
              >
                <p>位置 ({{ hover.x }}, {{ hover.y }})</p>
                <p>
                  RGB ({{ hover.rgb[0] }}, {{ hover.rgb[1] }}, {{ hover.rgb[2] }})
                </p>
                <p>
                  HSV ({{ hover.hsv[0].toFixed(0) }}°, {{ hover.hsv[1].toFixed(2) }},
                  {{ hover.hsv[2].toFixed(2) }})
                </p>
                <p>灰度 {{ hover.gray }}</p>
              </div>
            </div>
            <p class="mt-2 text-xs text-stone-400">
              鼠标悬停查看像素的 RGB / HSV / 灰度值（像素探针）
            </p>
          </div>

          <div class="card p-4">
            <HistogramChart :bins="histogram" :title="histogramTitle" />
            <p class="mt-2 text-xs text-stone-400">
              直方图横轴为像素值 0-255，纵轴为像素数量
            </p>
          </div>
        </div>
      </div>
    </template>

    <!-- ================= 过程 Tab ================= -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 1：图像载入与像素读取</h2>
          <p class="text-sm leading-relaxed text-stone-600">
            数字图像是像素矩阵。彩色图像的每个像素保存 R、G、B
            三个分量（各 8 bit，取值 0-255）。平台将图像读入内存后，所有转换操作均逐像素进行。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 2：灰度化</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            人眼对绿色最敏感、对蓝色最不敏感，因此灰度化按亮度感知加权：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            Gray = 0.299 × R + 0.587 × G + 0.114 × B
          </div>
          <div v-if="samplePixel" class="rounded-lg bg-brand-50 px-4 py-3 text-sm text-brand-800">
            以当前图像中心像素 ({{ samplePixel.x }}, {{ samplePixel.y }}) 为例：<br />
            R = {{ samplePixel.r }}，G = {{ samplePixel.g }}，B = {{ samplePixel.b }}<br />
            <span class="font-mono">{{ samplePixel.grayFormula }} → 灰度值 {{ samplePixel.gray }}</span>
          </div>
          <p v-else class="text-sm text-stone-400">在"演示"页选择图像后可查看实际计算示例</p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 3：通道分离</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            将 R、G、B 三个分量分别取出，各自构成一张单通道图像。演示页中"R 通道"等模式即展示该分量。
          </p>
          <div class="flex flex-wrap items-center gap-2 text-sm text-stone-600">
            <span class="chip bg-rose-100 text-rose-700">R 通道</span>
            <span>+</span>
            <span class="chip bg-emerald-100 text-emerald-700">G 通道</span>
            <span>+</span>
            <span class="chip bg-sky-100 text-sky-700">B 通道</span>
            <span class="mx-1 text-stone-400">叠加</span>
            <span class="text-stone-400">→</span>
            <span class="chip bg-stone-100 text-stone-700">彩色图像</span>
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 4：RGB → HSV 转换</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            HSV 用色相（Hue）、饱和度（Saturation）、明度（Value）描述颜色，更贴近人的感知：
          </p>
          <div class="mb-3 grid gap-3 md:grid-cols-3">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">V = max(R, G, B)</p>
              <p class="mt-1 text-xs text-stone-500">明度：最大分量（0-255 归一化到 0-1）</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">S = (max − min) / max</p>
              <p class="mt-1 text-xs text-stone-500">饱和度：0 为灰，1 为最鲜艳</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">H = 按最大分量分段</p>
              <p class="mt-1 text-xs text-stone-500">色相：0°-360° 对应红→绿→蓝→红</p>
            </div>
          </div>
          <div v-if="samplePixel" class="rounded-lg bg-brand-50 px-4 py-3 text-sm text-brand-800">
            中心像素 ({{ samplePixel.x }}, {{ samplePixel.y }})：RGB ({{ samplePixel.r }},
            {{ samplePixel.g }}, {{ samplePixel.b }}) → HSV ({{ samplePixel.h.toFixed(0) }}°,
            {{ samplePixel.s.toFixed(2) }}, {{ samplePixel.v.toFixed(2) }})
          </div>
        </div>
      </div>
    </template>
  </AlgorithmPage>
</template>
