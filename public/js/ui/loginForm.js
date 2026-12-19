// The title socket predates the login cookie. Reload with the cookie to get the
// server's identity and a fresh socket, keeping any ?room= invitation intact.
import { useState } from '../../vendor/hooks.module.js';
import { NAME_MAX_LEN } from '../../../shared/constants.js';
import { t } from '../../../shared/i18n.js';
import { accountError, accountRequest } from '../account.js';
import { Button, TextField, html } from './components.js';

export function LoginForm({ initialName, autoFocus }) {
  const [register, setRegister] = useState(false);
  const [identifier, setIdentifier] = useState(initialName);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const switchMode = () => {
    if (!register && identifier.includes('@')) {
      setEmail(identifier);
      setIdentifier('');
    } else if (!register && identifier.length > NAME_MAX_LEN) {
      setIdentifier('');
    }
    setRegister(!register);
    setPassword('');
    setError('');
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const name = identifier.trim();
    if (!name) return setError(register ? t('请输入博士代号') : t('请输入博士代号或邮箱'));
    if (register && name.includes('@')) return setError(t('博士代号不能包含 @'));
    if (register && (!email || !event.currentTarget.elements.email.validity.valid)) {
      return setError(t('请输入有效的邮箱地址'));
    }
    if (password.length < 8 || password.length > 128) return setError(t('密码长度应为 8 至 128 个字符'));
    setBusy(true);
    setError('');
    try {
      if (register) await accountRequest('register', { name, email: email.trim(), password });
      else await accountRequest('login', { identifier: name, password });
      location.reload();
    } catch (err) {
      setError(accountError(err));
      setBusy(false);
    }
  };

  return html`<form class="title-auth" method="post" autocapitalize="none" novalidate onSubmit=${submit} onInput=${() => setError('')}>
    <div class="title-auth__account">
      <button type="button" class="title-auth__switch" onClick=${switchMode} disabled=${busy}>
        ${register ? t('返回登录') : t('注册账号')}
      </button>
      <${TextField} label=${register ? t('博士代号') : t('博士代号或邮箱')} micro="CALLSIGN" size="lg" icon="user"
        name="identifier" autocomplete="username" value=${identifier} maxLength=${register ? NAME_MAX_LEN : 254}
        placeholder=${register ? t('输入你的代号（最多 {NAME_MAX_LEN} 字）', { NAME_MAX_LEN }) : t('博士代号或邮箱')}
        autoFocus=${autoFocus} onInput=${setIdentifier} disabled=${busy} />
    </div>
    ${register ? html`<${TextField} label=${t('邮箱')} micro="EMAIL" size="lg" type="email" name="email" autocomplete="email"
      placeholder="name@example.com" maxLength=${254} value=${email} onInput=${setEmail} disabled=${busy} />` : null}
    <${TextField} label=${t('密码')} micro="PASSWORD" size="lg" icon="key" type="password" name="password"
      autocomplete=${register ? 'new-password' : 'current-password'} placeholder=${register ? t('8 至 128 个字符') : t('输入密码')}
      maxLength=${128} value=${password} onInput=${setPassword} disabled=${busy} />
    ${error ? html`<div class="title-auth__error" role="alert">${error}</div>` : null}
    <${Button} type="submit" variant="primary" size="xl" block=${true} iconRight="chevrons" loading=${busy}>
      ${register ? t('注册') : t('开始')}
    <//>
  </form>`;
}
