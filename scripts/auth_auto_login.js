/**
 * scripts/auth_auto_login.js
 *
 * NJU 统一认证 — 自动填充凭证 + 自动完成滑块验证码
 *
 * 流程：页面点「登录」后若需要验证码，authserver 会把 longbow.slidercaptcha 滑块组件
 * 注入 #sliderCaptchaDiv，并通过 openSliderCaptcha.htl 拉取背景图 / 拼图。这里用
 * MutationObserver 监听该组件的出现，调用 slider_captcha_solver.js 在本地识别缺口位置，
 * 再派发合成鼠标事件完成拖动；验证签名的生成、请求发送以及登录表单提交全部由页面自身完成。
 * 识别失败会自动换图重试（最多 MAX_ATTEMPTS 次），仍失败则提示用户手动完成。
 */
(function () {
    'use strict';

    const KEYS = [
        'toggle-login', 'login_user', 'login_pass',
        'login_autofill', 'login_auto_captcha'
    ];

    // 同一页面生命周期内最多尝试次数（与 NJUlogin 的 DEFAULT_ATTEMPTS 一致）
    const MAX_ATTEMPTS = 5;
    // 匹配置信度低于此值时不盲拖，改为刷新换一张图
    const MIN_CONFIDENCE = 0.08;
    // 从验证码出现到松开鼠标的最短间隔（服务端对过快的验证会判失败）
    const MIN_SOLVE_DURATION = 1900;

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const waitFor = async (pred, timeout, step = 50) => {
        const end = performance.now() + timeout;
        while (performance.now() < end) {
            const v = pred();
            if (v) return v;
            await sleep(step);
        }
        return null;
    };
    const setNotice = (box, html, kind = 'ok') => {
        box.innerHTML = html;
        box.style.color = kind === 'warn' ? '#ffcc00' : '#4cd964';
        box.style.borderColor = box.style.color;
    };

    chrome.storage.local.get(KEYS, (cfg) => {
        if (cfg['toggle-login'] === false || cfg['login_autofill'] === false) return;
        const autoCaptcha = cfg['login_auto_captcha'] !== false;

        // ── 状态提示框 ──
        const box = document.createElement('div');
        box.className = 'nju-auto-login-notice';
        Object.assign(box.style, {
            position: 'fixed', top: '15px', left: '50%', transform: 'translateX(-50%)',
            zIndex: '10000', background: 'rgba(30,30,30,0.9)', color: '#4cd964',
            padding: '10px 20px', borderRadius: '25px', fontSize: '14px', fontWeight: 'bold',
            boxShadow: '0 4px 20px rgba(0,0,0,0.5)', border: '1px solid #4cd964',
            backdropFilter: 'blur(8px)', pointerEvents: 'none'
        });
        document.body.appendChild(box);

        function fill() {
            const u = document.getElementById('username');
            const p = document.getElementById('password');

            if (!u || !p) {
                setTimeout(fill, 200);
                return;
            }

            if (cfg['login_user']) {
                u.value = cfg['login_user'];
                u.dispatchEvent(new Event('input', { bubbles: true }));
            }
            if (cfg['login_pass']) {
                p.value = cfg['login_pass'];
                p.dispatchEvent(new Event('input', { bubbles: true }));
            }

            box.innerHTML = autoCaptcha
                ? '&#x2705; NJU-Hub: 凭证已填充，点击登录后滑块验证码将自动完成'
                : '&#x2705; NJU-Hub: 凭证已填充，请手动完成验证';
        }

        if (document.readyState === 'complete') fill();
        else window.addEventListener('load', fill);

        if (autoCaptcha) watchSliderCaptcha(box);
    });

    // ── 滑块验证码自动求解 ──
    function watchSliderCaptcha(box) {
        const Solver = globalThis.NJUSliderSolver;
        if (!Solver || !document.body) return;

        let attempts = 0;
        let busy = false;
        let timer = null;
        const seen = new Set();

        const img1 = () => document.getElementById('slider-img1');
        const img2 = () => document.getElementById('slider-img2');
        const handleEl = () => document.querySelector('#sliderDiv .slider');
        const containerEl = () => document.querySelector('#sliderDiv .sliderContainer');
        const widgetVisible = () => {
            const w = document.getElementById('captcha-id');
            return !!w && w.style.display !== 'none' && getComputedStyle(w).display !== 'none';
        };

        const toImageData = (img) => {
            const c = document.createElement('canvas');
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            const ctx = c.getContext('2d');
            ctx.drawImage(img, 0, 0);
            return ctx.getImageData(0, 0, c.width, c.height);
        };

        const schedule = () => {
            clearTimeout(timer);
            timer = setTimeout(solve, 120);
        };

        const observer = new MutationObserver((muts) => {
            let touched = false;
            for (const m of muts) {
                if (m.type === 'attributes') {
                    // openSliderCaptcha 换图时会更新 #slider-img1 的 src
                    if (m.target && m.target.id === 'slider-img1') touched = true;
                } else {
                    for (const n of m.addedNodes) {
                        if (n.nodeType !== 1) continue;
                        // 组件被（重新）注入：重置本轮尝试计数
                        if (n.id === 'captcha-id' || (n.querySelector && n.querySelector('#captcha-id'))) attempts = 0;
                    }
                    if (img1()) touched = true;
                }
            }
            if (touched) schedule();
        });
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });

        const stop = () => observer.disconnect();

        async function solve() {
            // 正在处理上一张图：重新排队，避免错过处理期间到达的新挑战
            if (busy) return schedule();
            if (!widgetVisible()) return;
            const el1 = img1();
            const el2 = img2();
            const handle = handleEl();
            if (!el1 || !el2 || !handle) return;

            const src = el1.getAttribute('src') || '';
            if (!src || seen.has(src)) return;
            seen.add(src);
            busy = true;
            const challengeAt = performance.now();
            try {
                // 等待图片解码完成
                const ready = await waitFor(
                    () => el1.complete && el1.naturalWidth > 0 && el2.complete && el2.naturalWidth > 0,
                    4000
                );
                if (!ready || !widgetVisible()) return;

                const result = Solver.locateGap(toImageData(el1), toImageData(el2));
                if (!result || result.moveLength <= 0 || result.moveLength > Solver.MAX_SLIDER_DISTANCE || result.confidence < MIN_CONFIDENCE) {
                    attempts += 1;
                    if (attempts >= MAX_ATTEMPTS) {
                        stop();
                        return setNotice(box, '&#x26a0;&#xfe0f; NJU-Hub: 无法识别滑块缺口，请手动完成验证', 'warn');
                    }
                    refreshCaptcha();
                    return;
                }
                setNotice(box, '&#128269; NJU-Hub: 已定位缺口，正在自动拖动滑块…');

                // 保证从验证码出现到松开鼠标不短于 MIN_SOLVE_DURATION
                const waitMs = challengeAt + MIN_SOLVE_DURATION + Math.random() * 300
                    - Solver.DRAG_DURATION_MS - performance.now();
                if (waitMs > 0) await sleep(waitMs);
                // 用户已经自己按住滑块则不干预
                if (/sliderContainer_active/.test(containerEl()?.className || '')) return;

                await Solver.performDrag(handle, result.moveLength);

                const outcome = await waitFor(() => {
                    const c = containerEl()?.className || '';
                    if (/sliderContainer_success/.test(c)) return 'success';
                    if (/sliderContainer_fail/.test(c)) return 'fail';
                    return null;
                }, 3000);
                if (outcome === 'success') {
                    stop();
                    setNotice(box, '&#x2705; NJU-Hub: 滑块验证通过，正在登录…');
                } else {
                    attempts += 1;
                    if (attempts >= MAX_ATTEMPTS) {
                        stop();
                        return setNotice(box, '&#x26a0;&#xfe0f; NJU-Hub: 滑块自动验证未通过，请手动完成', 'warn');
                    }
                    setNotice(box, '&#x26a0;&#xfe0f; NJU-Hub: 滑块验证未通过，正在重试…', 'warn');
                    // 组件约 1s 后会自动换图（openSliderCaptcha），MutationObserver 会再次触发 solve
                }
            } finally {
                busy = false;
            }
        }

        // 组件内部：reset() + openSliderCaptcha() → 新图 → observer 触发
        function refreshCaptcha() {
            const btn = document.querySelector('#sliderDiv .refreshIcon');
            if (btn) btn.click();
            else setNotice(box, '&#x26a0;&#xfe0f; NJU-Hub: 请手动完成验证', 'warn');
        }
    }
})();
