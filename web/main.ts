const status = document.querySelector<HTMLParagraphElement>('#status')!

try {
  const response = await fetch('/api/health')
  if (!response.ok || !(await response.json()).ok) {
    throw new Error('健康检查失败')
  }
  status.textContent = '服务器已连接'
  status.dataset.state = 'online'
} catch {
  status.textContent = '连接失败，请刷新重试'
  status.dataset.state = 'offline'
}
