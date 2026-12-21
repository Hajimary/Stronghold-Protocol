// Credentials are sent only to the same-origin HTTP endpoint. The browser holds the HttpOnly cookie.
import { t, N_ } from '../../shared/i18n.js';

const messages = {
  INVALID_NAME: N_('博士代号无效，请使用 1 至 12 个字符，不能包含 @'),
  INVALID_ALIAS: N_('假名无效，请使用 1 至 12 个字符，不能包含 @'),
  ALIAS_TAKEN: N_('这个名字已被占用，请换一个'),
  INVALID_EMAIL: N_('请输入有效的邮箱地址'),
  INVALID_PASSWORD: N_('密码长度应为 8 至 128 个字符'),
  DUPLICATE: N_('博士代号或邮箱已被注册'),
  INVALID_LOGIN: N_('博士代号、邮箱或密码不正确'),
  BANNED: N_('该账号已被封禁'),
  BUSY: N_('请求过于频繁，请稍后再试'),
  UNAUTHORIZED: N_('登录已失效，请重新登录'),
  FORBIDDEN: N_('无权执行此操作'),
  NOT_FOUND: N_('用户、房间或席位已不存在，请刷新列表'),
  WRONG_PHASE: N_('当前阶段无法调整，请刷新后重试'),
  STALE_MATCH: N_('对局已结束或切换，请重新选择房间'),
  STALE_PIECE: N_('干员或道具已变化，请刷新后重选'),
  BAD_TARGET: N_('本局无法调整这个目标，请检查禁用规则和装备条件'),
  INVALID_EDIT: N_('调整内容无效，请检查输入'),
  EDIT_FAILED: N_('未能完成调整，请刷新查看当前状态'),
};

export function accountError(error) {
  return Object.hasOwn(messages, error?.code) ? t(messages[error.code]) : t('账号服务暂时不可用，请稍后重试');
}

export async function accountRequest(action, body) {
  const response = await fetch('/api/account/' + action, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    signal: globalThis.AbortSignal?.timeout?.(15000),
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error('Account request failed'), { code: result.error });
  return result;
}
