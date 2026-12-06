import type { Component } from 'vue'

/**
 * 平台核心配置：所有模块与算法的单一数据源。
 * 路由、侧边导航、总览矩阵、章节卡片页均由本文件驱动。
 */

export type AlgorithmStatus = 'todo' | 'wip' | 'ready'

export interface AlgorithmMeta {
  /** 唯一 id（路由与配置引用） */
  id: string
  /** 中文名 */
  name: string
  /** 英文名 */
  nameEn: string
  /** 一句话：该算法完成什么功能 */
  summary: string
  /** 详细功能说明 */
  description: string
  /** 标签：传统 / 深度学习 / 可训练 等 */
  tags: string[]
  /** 原理要点（原理 Tab 列表） */
  points: string[]
  /** 计划使用的数据集（数据 Tab） */
  datasets: { name: string; note: string }[]
  /** 展示亮点（过程 Tab / 页面简介） */
  highlights: string[]
  /** 实现状态 */
  status: AlgorithmStatus
  /** 视图组件（懒加载） */
  component: () => Promise<Component>
  /** 涉及的视觉任务（总览矩阵用） */
  tasks?: string[]
  /** 涉及的图像处理方法（总览矩阵用） */
  methods?: string[]
}

export interface SectionMeta {
  id: 'basics' | 'tasks' | 'advanced'
  name: string
  nameEn: string
  intro: string
  algorithms: AlgorithmMeta[]
}

/** 总览矩阵：视觉任务列表 */
export const taskList = [
  { id: 'classification', name: '图像分类' },
  { id: 'segmentation', name: '图像分割' },
  { id: 'detection', name: '目标检测' },
  { id: 'biometrics', name: '生物特征识别' },
  { id: 'tracking', name: '目标跟踪' },
] as const

/** 总览矩阵：方法列表 */
export const methodList = [
  { id: 'filtering', name: '滤波与平滑' },
  { id: 'enhancement', name: '图像增强' },
  { id: 'convolution', name: '卷积' },
  { id: 'edge', name: '边缘检测' },
  { id: 'feature', name: '特征提取' },
  { id: 'stitching', name: '图像拼接' },
] as const

const img = (path: string) => import(`../views/algorithms/${path}.vue`)

export const sections: SectionMeta[] = [
  {
    id: 'basics',
    name: '基础算法',
    nameEn: 'Fundamentals',
    intro: '图像表示、滤波平滑、增强、卷积、边缘检测、特征提取与图像拼接。传统方法全部在浏览器内手写实现，可交互调参。',
    algorithms: [
      {
        id: 'image-representation',
        name: '图像表示',
        nameEn: 'Image Representation',
        summary: '展示数字图像在灰度、RGB、HSV 空间的表示与转换',
        description:
          '数字图像的基础：灰度图像记录像素强度；RGB 图像用红绿蓝三通道叠加成色；HSV 用色调、饱和度、明度描述颜色，更适合人对颜色的直观理解。本页提供颜色空间切换、三通道分离查看与灰度直方图统计。',
        tags: ['基础概念', '可交互'],
        points: [
          '灰度化：Gray = 0.3R + 0.59G + 0.11B（课件公式）',
          'RGB 与 HSV 的相互转换公式',
          '直方图：统计各强度值像素出现次数',
        ],
        datasets: [
          { name: '预置彩色样例图（风景/建筑/水果）', note: '适合观察三通道差异' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['通道分离查看', '颜色空间实时切换', '直方图联动'],
        status: 'ready',
        component: () => img('ImageRepresentation'),
        tasks: [],
        methods: [],
      },
      {
        id: 'image-filtering',
        name: '图像滤波与平滑',
        nameEn: 'Image Filtering & Smoothing',
        summary: '均值、高斯、中值、双边滤波的去噪与平滑演示',
        description:
          '滤波是卷积的直接应用。均值滤波取邻域平均，简单但会模糊边缘；高斯滤波按距离加权，平滑更自然；中值滤波取邻域中位数，对椒盐噪声效果显著；双边滤波兼顾空间距离与像素值差异，保边去噪。',
        tags: ['传统', '可交互', '卷积'],
        points: [
          '均值滤波：3×3/5×5 邻域平均',
          '高斯滤波：权重随距离高斯衰减，参数 σ 控制平滑强度',
          '中值滤波：非线性滤波，去除椒盐噪声',
          '双边滤波：空间核 × 值域核，保边平滑',
        ],
        datasets: [
          { name: '预置样例图 + 叠加椒盐/高斯噪声', note: '对比不同滤波去噪效果' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['噪声类型切换', '核大小与 σ 滑块', '四滤波同屏对比'],
        status: 'ready',
        component: () => img('ImageFiltering'),
        tasks: ['biometrics'],
        methods: ['filtering'],
      },
      {
        id: 'image-enhancement',
        name: '图像增强',
        nameEn: 'Image Enhancement',
        summary: '直方图均衡化、伽马校正与图像锐化',
        description:
          '增强改善图像的视觉效果或突出有用信息。直方图均衡化重新分配灰度级使对比度最大化，CLAHE 在局部块内均衡避免噪声放大；伽马校正按幂律调整亮度；锐化用拉普拉斯算子或反锐化掩模增强边缘细节。',
        tags: ['传统', '可交互'],
        points: [
          '直方图均衡化：累积分布函数映射灰度级',
          'CLAHE：局部块均衡 + 对比度限制',
          '伽马校正：out = in^γ',
          '锐化：原图 + k × 拉普拉斯 / 反锐化掩模',
        ],
        datasets: [
          { name: '预置低对比度/暗光/雾霾样例图', note: '由实拍照片合成退化，增强效果明显' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['处理前后直方图联动', 'γ 滑块实时预览', '锐化强度调节'],
        status: 'ready',
        component: () => img('ImageEnhancement'),
        tasks: ['biometrics'],
        methods: ['enhancement'],
      },
      {
        id: 'convolution-lab',
        name: '卷积实验室',
        nameEn: 'Convolution Lab',
        summary: '自定义卷积核，实时观察卷积运算效果',
        description:
          '卷积是深度学习和图像处理的核心运算。本页允许手动编辑 3×3/5×5 卷积核，实时预览卷积结果，直观理解"核的数值决定图像变换"这一思想，并提供 Sobel、浮雕、锐化、模糊等预设核。',
        tags: ['传统', '深度学习基础', '可交互'],
        points: [
          '卷积公式：r(i,j) = Σ I(k,l)·f(k,l)（课件 ch2.4）',
          '核求和为 0 时提取差异（边缘），为正数且归一化时做平滑',
          'RGB 图像逐通道卷积后加权求和',
        ],
        datasets: [
          { name: '预置样例图（实拍/渐变）', note: '机场实拍图边缘纹理丰富，适合 Sobel/锐化核' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['手填卷积核实时预览', '预设核一键载入', '卷积过程动画（滑动窗口）'],
        status: 'ready',
        component: () => img('ConvolutionLab'),
        tasks: ['classification', 'segmentation', 'detection', 'tracking'],
        methods: ['convolution'],
      },
      {
        id: 'edge-detection',
        name: '边缘检测',
        nameEn: 'Edge Detection',
        summary: 'Sobel/Roberts/Laplace 算子与 Canny 四步管线分步演示',
        description:
          '边缘是灰度剧烈变化处，即一阶导数极大值。一阶算子（Roberts/Sobel/Prewitt）用差分模板卷积求梯度；Canny 是经典最优边缘检测器：高斯平滑 → 梯度计算 → 非极大值抑制 → 双阈值滞后连接，本页对其四步管线逐步可视化。',
        tags: ['传统', '分步过程'],
        points: [
          '梯度幅值：|∇I| = sqrt(Ix² + Iy²)，方向 θ = atan2(Iy, Ix)',
          'Sobel 模板纵向 1,2,1 起平滑作用（课件提问）',
          'Canny：高斯去噪 → 梯度 → NMS 细化边缘 → 双阈值 + 8 邻域连接',
        ],
        datasets: [
          { name: '预置样例图（建筑/物品/人脸）', note: '轮廓清晰' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['算子切换对比', 'Canny 四步分步播放', '双阈值滑块实时调节'],
        status: 'ready',
        component: () => img('EdgeDetection'),
        tasks: ['segmentation'],
        methods: ['edge'],
      },
      {
        id: 'feature-extraction',
        name: '特征提取',
        nameEn: 'Feature Extraction',
        summary: 'LBP、HOG、Harris 角点与 ORB/SIFT 特征点匹配',
        description:
          '手工特征时代的方法：LBP 编码中心像素与邻域的明暗关系（59 种均衡模式）；HOG 统计梯度方向直方图描述轮廓；Harris 检测角点；SIFT 通过 DoG 极值、方向分配、128 维描述子获得尺度旋转不变性，配合 RANSAC 用于图像匹配。',
        tags: ['传统', '特征工程', '分步过程'],
        points: [
          'LBP：3×3 邻域二值编码，均衡模式 58+1 种',
          'HOG：梯度 → cell 方向直方图 → 块归一化',
          'Harris：二阶矩矩阵角点响应 R = detM − k(traceM)²',
          'SIFT 四步：DoG 极值检测 → 方向分配 → 描述子 → 匹配',
        ],
        datasets: [
          { name: '课件同款样例图（人脸/纹理/建筑物）', note: '与 PPT 对照' },
          { name: '预置图像对', note: '特征点匹配演示' },
        ],
        highlights: ['LBP 模式直方图', 'HOG 梯度方向可视化', 'SIFT 分步演示 + 匹配连线'],
        status: 'ready',
        component: () => img('FeatureExtraction'),
        tasks: ['classification', 'biometrics', 'face'],
        methods: ['feature'],
      },
      {
        id: 'image-stitching',
        name: '图像拼接',
        nameEn: 'Image Stitching',
        summary: 'SIFT/ORB 匹配 + RANSAC + 单应变换 + 融合的全景拼接实例',
        description:
          '课件 ch2 实例。流程：提取特征点 → 匹配 → RANSAC 剔除误匹配并估计单应矩阵 H → 图像变换对齐 → 重叠区域融合。本页展示每一步的中间结果，最终输出无缝全景图。',
        tags: ['传统', '综合实例', '分步过程'],
        points: [
          '特征点匹配：描述子最近邻距离',
          'RANSAC：随机采样最小点集拟合 H，内点最多的模型胜出',
          '单应矩阵 H 由匹配点对求解（Ah=0，最小二乘）',
          '融合：重叠区域像素取平均 / 加权',
        ],
        datasets: [
          { name: '预置重叠图像对（校园/街道/室内）', note: '拍摄时相邻两图重叠约 30%' },
          { name: '本地上传两图', note: '需存在重叠区域' },
        ],
        highlights: ['匹配连线（内点/外点分色）', 'RANSAC 剔除过程动画', '全景图结果'],
        status: 'ready',
        component: () => img('ImageStitching'),
        tasks: [],
        methods: ['stitching'],
      },
    ],
  },
  {
    id: 'tasks',
    name: '视觉任务',
    nameEn: 'Vision Tasks',
    intro: '围绕六大视觉任务，每个任务提供传统方法与深度学习两条路线，侧重推理演示，部分模型支持浏览器内训练。',
    algorithms: [
      {
        id: 'image-classification',
        name: '图像分类',
        nameEn: 'Image Classification',
        summary: '词袋模型全流程 + LeNet 浏览器训练 + ResNet 推理与热力图',
        description:
          '传统路线：词袋模型（denseSIFT 特征 → K-Means 构造视觉词典 → 直方图量化 → 线性 SVM 分类），对应课件 ch3.2 与 ch1.6 的 LBP 直方图分类实例。深度学习路线：LeNet-5 在浏览器内用反向传播真实训练 MNIST，ResNet18 推理并可视化类激活热力图（CAM）。',
        tags: ['传统', '深度学习', '可训练', '分步过程'],
        points: [
          '词袋模型四步：denseSIFT 特征 → K-Means 词典 → 直方图量化 → 线性 SVM',
          'LeNet-5：卷积 5×5 ×2 + 平均池化 ×2 + 全连接 ×3，Adam 训练',
          'ResNet 残差连接：学习残差而非直接映射，解决深层网络退化',
          '类激活热力图 CAM：把 FC 权重搬回特征图，定位分类依据区域',
        ],
        datasets: [
          { name: '纹理样例集（6 类 × 12 张）', note: '程序生成：竖纹/横纹/棋盘/圆点/斜纹/砖纹，词袋模型演示' },
          { name: 'MNIST 子集（1000 训练 + 500 测试）', note: 'LeNet-5 浏览器内训练与手写板识别' },
          { name: 'ImageNet 风格样例照片（6 张）', note: '棕熊/老虎/拉布拉多/卡车/豹/狮子，ResNet18 推理 + CAM' },
        ],
        highlights: ['词典视觉单词可视化', '手写板实时识别', '训练损失/准确率曲线', 'CAM 热力图'],
        status: 'ready',
        component: () => img('ImageClassification'),
        tasks: ['classification'],
        methods: ['classification'],
      },
      {
        id: 'image-segmentation',
        name: '图像分割',
        nameEn: 'Image Segmentation',
        summary: 'K-Means 颜色聚类 + 阈值分割（Otsu）+ 区域生长',
        description:
          '三个经典无监督分割方法，对应课件 ch3.2：K-Means 按颜色把像素聚类成 K 个区域（kmeans++ 初始化 + 迭代收敛）；阈值分割基于灰度直方图，Otsu 自动求最优阈值，也可手动拖动阈值线实时观察二值化效果；区域生长从交互式种子点出发，按颜色相似性准则把连通像素逐步合并成目标区域。',
        tags: ['传统', '可交互', '动画演示'],
        points: [
          'K-Means：kmeans++ 初始化 → 分配像素 → 更新簇中心，SSE 单调下降至收敛',
          'Otsu：最大化类间方差 σ²=w₀w₁(μ₀−μ₁)²，自动找到双峰直方图的分割点',
          '区域生长：种子点 + 相似性准则（RGB 距离容差）+ 8 邻域 BFS 连通扩张',
        ],
        datasets: [
          { name: '婴儿图（1762×1184）', note: '课件同款 K-Means 颜色聚类演示' },
          { name: '几何形状图（520×520）', note: '双峰灰度直方图，阈值分割与区域生长演示' },
        ],
        highlights: ['K 值滑块实时分割', '直方图叠加阈值线', '区域生长扩散动画'],
        status: 'ready',
        component: () => img('ImageSegmentation'),
        tasks: ['segmentation'],
        methods: ['segmentation'],
      },
      {
        id: 'object-detection',
        name: '目标检测',
        nameEn: 'Object Detection',
        summary: 'IoU/NMS 概念工具 + Viola-Jones + YOLOv8n 实时检测',
        description:
          '基础概念：边界框、锚框、IoU、NMS（课件 ch5.1）做成交互计算工具。传统路线：Viola-Jones 级联人脸检测（Haar + 积分图 + AdaBoost），浏览器摄像头实时运行。深度学习路线：YOLOv8n 推理，附 R-CNN → Faster R-CNN → Mask R-CNN 演进讲解。',
        tags: ['传统', '深度学习', '实时', '可交互'],
        points: [
          'IoU = 交集 / 并集，衡量框重合度',
          'NMS：按得分排序，抑制 IoU 超阈值的重复框',
          'Viola-Jones：Haar 特征 + 积分图加速 + AdaBoost 级联',
          'YOLO：一次前向回归全部框与类别，单阶段实时检测',
        ],
        datasets: [
          { name: 'COCO 示例图', note: 'YOLOv8n 推理' },
          { name: '摄像头实时', note: 'Viola-Jones / YOLO 实时检测' },
        ],
        highlights: ['IoU 计算器', 'NMS 过程动画', '摄像头实时检测'],
        status: 'ready',
        component: () => img('ObjectDetection'),
        tasks: ['detection'],
        methods: ['feature'],
      },
      {
        id: 'fingerprint-recognition',
        name: '指纹识别',
        nameEn: 'Fingerprint Recognition',
        summary: '指纹增强 → 方向场 → 二值化细化 → 细节点提取与匹配',
        description:
          '生物特征识别中市场占比最高的技术（课件 ch6.3）。全管线可视化：合成指纹生成（脊线相位模型）→ 方向场估计（Sobel + 结构张量）→ Gabor 带通增强 → 二值化 → Zhang-Suen 细化 + 毛刺剔除 → 细节点（端点/分叉点）提取 → 细节点匹配。匹配演示对比「同一枚指纹旋转后」与「不同指纹」的匹配分数。',
        tags: ['传统', '生物特征', '分步过程'],
        points: [
          '方向场：Sobel 梯度 → 块内结构张量 → 脊线方向（垂直梯度方向）',
          'Gabor 增强：带通核沿垂直脊线方向振荡，放大脊线频率成分',
          '细节点：骨架 Crossing Number，CN=1 端点 / CN=3 分叉点（二级特征）',
          '匹配：参考点对估计旋转平移，几何一致细节点计数打分',
        ],
        datasets: [
          { name: '程序合成指纹', note: '脊线相位模型生成，参数可控（脊线周期/噪声/断纹），随种子变化' },
          { name: '旋转与噪声变体', note: '同一指纹旋转 5°~40° + 不同传感器噪声，模拟重新采集' },
        ],
        highlights: ['六步管线中间结果', '方向场覆盖显示', '细节点标记与匹配连线', '同指纹/异指纹分数对比'],
        status: 'ready',
        component: () => img('FingerprintRecognition'),
        tasks: ['biometrics'],
        methods: ['enhancement', 'feature'],
      },
      {
        id: 'object-tracking',
        name: '目标跟踪',
        nameEn: 'Object Tracking',
        summary: 'Lucas-Kanade 稀疏光流 + NCC 模板匹配（合成运动序列演示）',
        description:
          '传统路线两大经典方法，在合成运动序列（静态纹理背景 + 棋盘目标沿已知路径平移，含 GT 真值）上完整演示。Lucas-Kanade 稀疏光流：Harris 角点检测 → 局部窗口亮度恒定最小二乘求位移（2×2 正规方程）→ 箭头可视化 + 中位流框跟踪。NCC 模板匹配：首帧框取模板 → 零均值归一化互相关 + 积分图加速 + 由粗到精搜索 → 响应图与误差曲线可视化。',
        tags: ['传统', '可交互', '动画演示'],
        points: [
          '光流：像素在相邻帧间的位移矢量场，亮度恒定约束 Ix·u + Iy·v = −It',
          'Harris：结构张量角点响应 R = det(M) − k·trace(M)²，挑「好点」跟踪',
          'LK：局部窗口最小二乘，2×2 正规方程求 (u,v)，迭代收敛亚像素',
          'NCC：零均值归一化互相关，积分图 O(1) 窗口统计 + 由粗到精搜索',
        ],
        datasets: [
          { name: '合成运动序列', note: '30 帧 320×240，棋盘目标沿已知路径平移（GT 轨迹用于误差评估）' },
          { name: '模板与搜索窗', note: '第 0 帧框取 48×48 模板，预测式搜索半径 20~60px 可调' },
        ],
        highlights: ['光流箭头逐帧动画', '中位流框跟踪 vs GT', 'NCC 响应图', '跟踪误差曲线'],
        status: 'ready',
        component: () => img('ObjectTracking'),
        tasks: ['tracking'],
        methods: ['feature'],
      },
    ],
  },
  {
    id: 'advanced',
    name: '提升与前沿',
    nameEn: 'Advanced',
    intro: '较新研究内容与经典算法改进，汇报第三部分"自我提升"。',
    algorithms: [
      {
        id: 'gaussian-splatting',
        name: '3D 高斯泼溅',
        nameEn: '3D Gaussian Splatting',
        summary: '照片采集 → 掩膜 → COLMAP 稀疏重建 → 3DGS 训练与实时渲染全流程演示',
        description:
          '3DGS（SIGGRAPH 2023 最佳论文）是三维重建与神经渲染的前沿范式：用环绕拍摄的照片经 COLMAP 稀疏重建得到 3D 点云，以点初始化数百万个 3D 高斯，通过可微泼溅光栅化 + α 混合渲染图像，用 L1 + D-SSIM 损失反向优化高斯参数，最终实现任意新视角的实时照片级渲染。本页使用真实重建数据，把完整链路可视化：133 张环绕实拍照片墙 → 前景掩膜对比 → SIFT 匹配 + RANSAC → COLMAP 稀疏点云可旋转查看（真实 points3D.bin，34,371 点）→ 训练输出的动态模型渲染视频。',
        tags: ['前沿', '三维重建', '深度学习', '综合实例'],
        points: [
          '管线五步：照片采集 → 前景掩膜 → SfM 稀疏重建（COLMAP）→ 3DGS 初始化与优化 → 实时渲染',
          '稀疏重建：SIFT 匹配 + RANSAC 求相机位姿，多视图三角化 3D 点（本数据 34,371 点，平均 track 4.7）',
          '高斯泼溅：每个高斯带 3D 协方差 Σ，投影到屏幕 Σ\' = JWΣWᵀJᵀ，按深度排序逐像素 α 混合',
          '优化：L1 + λ·D-SSIM 损失反传 μ/Σ/c/α，自适应密度控制（分裂/克隆/剪枝）',
          '优势：显式场景表示 + 可微光栅化，训练快（分钟级）、渲染实时（60fps），无需 NeRF 的逐点 MLP 查询',
        ],
        datasets: [
          { name: '环绕实拍照片集（133 张）', note: '以展品为中心 360° 拍摄，黑背景棚拍，页面展示其中 8 张' },
          { name: '前景掩膜图（3 组对照）', note: '背景置黑处理，页面提供滑动对比/并排/差异热力图三种视图' },
          { name: 'COLMAP sparse 输出', note: '真实 points3D.bin（3MB，34,371 点），浏览器内解析并软件渲染' },
          { name: '3DGS 训练渲染视频', note: '训练收敛后模型的实时渲染输出（2.4 倍速，60fps）' },
        ],
        highlights: ['环绕采集照片墙', '掩膜滑动对比', 'RANSAC 剔除动画', '点云拖拽旋转查看', '动态模型视频'],
        status: 'ready',
        component: () => img('GaussianSplatting'),
        tasks: [],
        methods: ['feature'],
      },
    ],
  },
]

/** 所有算法的扁平映射（路由与详情页使用） */
export const algorithmMap: Record<string, AlgorithmMeta> = Object.fromEntries(
  sections.flatMap((s) => s.algorithms.map((a) => [a.id, a])),
)

/** 通过 id 获取算法元数据 */
export function getAlgorithm(id: string): AlgorithmMeta | undefined {
  return algorithmMap[id]
}
