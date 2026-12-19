// Credentials are sent only to the same-origin HTTP endpoint. The browser holds the HttpOnly cookie.
import { t, N_ } from '../../shared/i18n.js';

const messages = {
  INVALID_NAME: N_('博士代号无效，请使用 1 至 12 个字符，不能包含 @'),
  INVALID_EMAIL: N_('请输入有效的邮箱地址'),
  INVALID_PASSWORD: N_('密码长度应为 8 至 128 个字符'),
  DUPLICATE: N_('博士代号或邮箱已被注册'),
  INVALID_LOGIN: N_('博士代号、邮箱或密码不正确'),
  BANNED: N_('该账号已被封禁'),
  BUSY: N_('请求过于频繁，请稍后再试'),
  UNAUTHORIZED: N_('登录已失效，请重新登录'),
  FORBIDDEN: N_('无权执行此操作'),
  NOT_FOUND: N_('用户、房间或席位已不存在，请刷新列表'),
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
