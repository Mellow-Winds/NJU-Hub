/**
 * scripts/auth_auto_login.js
 *
 * NJU 统一认证 — 仅自动填充凭证
 * 滑块验证码由用户手动完成
 */
(function () {
    'use strict';

    const KEYS = [
        'toggle-login', 'login_user', 'student_id', 'login_pass',
        'login_autofill'
    ];
    const MAX_ATTEMPTS = 50;
    const getUserId = cfg => cfg['login_user'] || cfg['student_id'];

    chrome.storage.local.get(KEYS, (cfg) => {
        if (cfg['toggle-login'] === false || cfg['login_autofill'] === false) return;

        function fill(attempt = 0) {
            const u = document.getElementById('username');
            const p = document.getElementById('password');

            if (!u || !p) {
                if (attempt < MAX_ATTEMPTS) {
                    setTimeout(() => fill(attempt + 1), 200);
                }
                return;
            }

            const uid = getUserId(cfg);
            let filled = false;
            if (uid) {
                u.value = uid;
                u.dispatchEvent(new Event('input', { bubbles: true }));
                filled = true;
            }
            if (cfg['login_pass']) {
                p.value = cfg['login_pass'];
                p.dispatchEvent(new Event('input', { bubbles: true }));
                filled = true;
            }

            if (!filled) return;

            const box = document.createElement('div');
            box.className = 'nju-auto-login-notice';
            Object.assign(box.style, {
                position: 'fixed', top: '15px', left: '50%', transform: 'translateX(-50%)',
                zIndex: '10000', background: 'rgba(30,30,30,0.9)', color: '#4cd964',
                padding: '10px 20px', borderRadius: '25px', fontSize: '14px', fontWeight: 'bold',
                boxShadow: '0 4px 20px rgba(0,0,0,0.5)', border: '1px solid #4cd964',
                backdropFilter: 'blur(8px)', pointerEvents: 'none'
            });
            box.innerHTML = '&#x2705; NJU-Hub: 凭证已填充，请手动完成验证';
            document.body.appendChild(box);
        }

        if (document.readyState === 'complete') fill(0);
        else window.addEventListener('load', () => fill(0), { once: true });
    });
})();
