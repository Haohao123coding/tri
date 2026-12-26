export const characters = ['丹枫', '玄羽', '赤焰', '霜白', '青岚', '长林', '夜影', '凌霄']

// 保留角色名和座号作为私信地址。用户名也会出现在牌桌和战报的 HTML 中。
export function usernameError(name: string, taken: string[] = []) {
  if (!name) return ''
  if (!/^[\p{L}\p{N}_-]{1,16}$/u.test(name)) return '用户名限 16 个字，可用文字、数字、下划线和短横线'
  if (characters.includes(name) || /^0*[1-8]$|^\d+号位$/.test(name)) return '请避开角色名和座号'
  if (taken.includes(name)) return '用户名已被占用，请换一个'
  return ''
}
