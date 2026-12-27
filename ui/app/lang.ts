import { setLang } from '@shared/i18n'
// 语言由主进程放在地址里，必须在其他界面模块之前加载
const en = new URLSearchParams(location.search).get('lang') === 'en'
setLang(en ? 'en' : 'zh'); document.documentElement.lang = en ? 'en' : 'zh-CN'
