import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import router from './router'

// 应用入口：挂载路由后渲染根组件
document.documentElement.dataset.app = 'cv-vision-platform'
createApp(App).use(router).mount('#app')
