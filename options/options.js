document.addEventListener('DOMContentLoaded', () => {

    // The shared controller is loaded before this page script.
    NjuDropdown.initAll();

    const SWITCH_CHECK_SVG = '<svg class="switch-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 12 4 4 8-8"/></svg>';
    const decorateSwitches = (root = document) => {
        root.querySelectorAll('.switch .slider').forEach(slider => {
            if (!slider.querySelector('.switch-check')) slider.insertAdjacentHTML('beforeend', SWITCH_CHECK_SVG);
        });
    };
    decorateSwitches();
    new MutationObserver(() => decorateSwitches()).observe(document.body, { childList: true, subtree: true });


    // ============================================================
    // 1. MD3 Ripple Effect
    // ============================================================

    /**
     * Attach Material Design 3 ripple effect to an element.
     * @param {Element} el — target element
     * @param {string} [animClass='animate'] — CSS animation class ('animate' or 'animate-nav')
     */
    function attachRipple(el, animClass = 'animate') {
        if (el.dataset.ripple) return;
        el.dataset.ripple = '1';
        el.style.position = el.style.position || 'relative';
        el.style.overflow = 'hidden';

        const getPointerPos = (e) => {
            const rect = el.getBoundingClientRect();
            const x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
            const y = (e.touches ? e.touches[0].clientY : e.clientY) - rect.top;
            return { x, y };
        };

        const spawn = (e) => {
            const { x, y } = getPointerPos(e);
            const size = Math.max(el.clientWidth, el.clientHeight) * 2;
            const ripple = document.createElement('span');
            ripple.className = 'ripple';
            ripple.style.width = ripple.style.height = size + 'px';
            ripple.style.left = (x - size / 2) + 'px';
            ripple.style.top = (y - size / 2) + 'px';
            el.appendChild(ripple);

            // Force reflow then animate
            ripple.offsetHeight;
            ripple.classList.add(animClass);

            ripple.addEventListener('animationend', () => ripple.remove());
        };

        el.addEventListener('pointerdown', spawn);
    }

    /** Auto-attach ripple to all interactive elements */
    function initRipples() {
        // Nav items get the contained nav ripple
        document.querySelectorAll('.nav-item').forEach(el => attachRipple(el, 'animate-nav'));

        // Other interactive elements get the default expansive ripple
        const otherSelectors = [
            '.btn-save',
            '.btn-small',
            '.color-chip',
            '.nju-modal-close',
            '#btn-view-schedule',
            '#btn-clear-schedule',
            '#schedule-open-ehall',
        ];
        otherSelectors.forEach(sel => {
            document.querySelectorAll(sel).forEach(el => attachRipple(el, 'animate'));
        });
    }

    // ============================================================
    // 2. Material Color Utilities — Theme Management
    // ============================================================

    const MCU = window.MaterialColorUtils;
    const MATERIAL_MODE_KEY = 'ui_material_mode';
    const SEASONAL_COLOR_KEY = 'ui_seasonal_color_enabled';
    let _currentSourceColor = '#0ea5e9';

    const applyTheme = ({ color }) => {
        const safeColor = (typeof color === 'string' && color.trim()) ? color.trim() : '#0ea5e9';
        _currentSourceColor = safeColor;

        if (MCU) {
            MCU.applyTheme(safeColor, false);
        } else {
            document.documentElement.style.setProperty('--primary', safeColor);
        }

        document.documentElement.setAttribute('data-theme', 'light');
        document.documentElement.dataset.njuMode = 'liquid-glass';
        document.documentElement.dataset.njuGlobalMode = 'liquid-glass';

        const colorInput = document.getElementById('ui-theme-color');
        if (colorInput) colorInput.value = safeColor;

        let matchedPreset = false;
        document.querySelectorAll('.color-chip[data-color]').forEach((btn) => {
            const match = btn.dataset.color?.toLowerCase() === safeColor.toLowerCase();
            if (match) matchedPreset = true;
            btn.classList.toggle('active', match);
        });
        const customBtn = document.getElementById('ui-theme-custom-btn');
        const customDot = document.getElementById('ui-theme-custom-dot');
        const preview = document.getElementById('ui-color-preview');
        const hexInput = document.getElementById('ui-color-hex');
        if (customDot) customDot.style.background = safeColor;
        if (preview) preview.style.background = safeColor;
        if (hexInput && document.activeElement !== hexInput) hexInput.value = safeColor;
        if (customBtn) customBtn.classList.toggle('active', !matchedPreset);
    };

    const applyFont = (fontKey) => {
        const nextFont = fontKey || 'google-sans-flex';
        document.documentElement.setAttribute('data-font', nextFont);
        const fontDropdown = NjuDropdown.getById('ui-font-family');
        if (fontDropdown) fontDropdown.setValue(nextFont, true);
    };

    const UI_KEYS = ['ui_theme_color', 'ui_font_family', SEASONAL_COLOR_KEY];
    const uiStorage = chrome.storage.sync;

    const refreshTheme = () => {
        uiStorage.get(['ui_theme_color'], (uiData) => {
            if (chrome.runtime.lastError) return;
            applyTheme({ color: uiData.ui_theme_color || '#0ea5e9' });
        });
    };

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync') return;
        if (changes.ui_theme_color) {
            refreshTheme();
        }
        if (changes[SEASONAL_COLOR_KEY]) {
            const seasonalToggle = document.getElementById('ui-seasonal-color');
            if (seasonalToggle) seasonalToggle.checked = changes[SEASONAL_COLOR_KEY].newValue === true;
        }
    });

    const persistTheme = async ({ color }) => {
        await uiStorage.set({ ui_theme_color: color, ui_theme_mode: 'light', [MATERIAL_MODE_KEY]: 'liquid-glass' });
    };

    const persistFont = async (fontKey) => {
        await uiStorage.set({ ui_font_family: fontKey });
    };

    // ============================================================
    // 3. Tab Switching — Fade Through Transition
    // ============================================================

    const tabs = document.querySelectorAll('.nav-item');
    const sections = document.querySelectorAll('.settings-section');

    /**
     * Switch to a section: hide current immediately, show new with animation.
     * Clean and simple — no exit animation overlap.
     */
    function switchSection(targetId) {
        const targetSection = document.getElementById(targetId);
        if (!targetSection || targetSection.classList.contains('active')) return;

        // Hide all sections immediately
        sections.forEach(s => s.classList.remove('active'));

        // Show target with entrance animation
        targetSection.classList.add('active');

        // Re-trigger card stagger by resetting animation
        targetSection.querySelectorAll('.card').forEach(card => {
            card.style.animation = 'none';
            card.offsetHeight; // force reflow
            card.style.animation = '';
        });

        // Update tab active state
        tabs.forEach(t => {
            t.classList.remove('active');
            delete t.dataset.liquidGlass;
        });
        const activeTab = document.querySelector(`.nav-item[data-target="${targetId}"]`);
        if (activeTab) {
            activeTab.classList.add('active');
            activeTab.dataset.liquidGlass = 'capsule';
        }
        window.NjuLiquidGlass?.refresh();
    }

    document.querySelectorAll('.btn-save, .btn-small, .btn-sync, .about-link-button, .color-chip').forEach(el => {
        if (!el.dataset.liquidGlass) el.dataset.liquidGlass = 'capsule';
    });
    document.querySelectorAll('.sidebar-social-link').forEach(el => {
        if (!el.dataset.liquidGlass) el.dataset.liquidGlass = 'circle';
    });

    tabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            switchSection(tab.dataset.target);
        });
    });

    // ============================================================
    // 4. Password Toggle (Eye Icon)
    // ============================================================

    const EYE_OPEN_SVG = `
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path fill="currentColor" d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7Zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10Z"/>
        </svg>
    `;
    const EYE_OFF_SVG = `
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path fill="currentColor" d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7Zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10Z" opacity="0.35"/>
            <path d="M3 3l18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
    `;

    document.querySelectorAll('.toggle-password, .md3-toggle-pw').forEach((iconEl) => {
        iconEl.addEventListener('click', () => {
            const targetId = iconEl.dataset.togglePw;
            const input = targetId ? document.getElementById(targetId) : iconEl.closest('.password-wrapper, .md3-field')?.querySelector('input');
            if (!input) return;
            const isPassword = input.type === 'password';
            input.type = isPassword ? 'text' : 'password';
            iconEl.innerHTML = isPassword ? EYE_OFF_SVG : EYE_OPEN_SVG;
            iconEl.setAttribute('aria-pressed', isPassword ? 'true' : 'false');
            iconEl.setAttribute('aria-label', isPassword ? '隐藏密码' : '显示密码');
            input.focus();
        });
    });

    // ============================================================
    // 5. Personalization Bindings
    // ============================================================

    const bindPersonalize = () => {
        // Color chips
        document.querySelectorAll('.color-chip').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const chosen = btn.dataset.color;
                applyTheme({ color: chosen });
                await persistTheme({ color: chosen });
            });
        });

        // Custom glass HSV color picker popover
        const customBtn = document.getElementById('ui-theme-custom-btn');
        const popover = document.getElementById('ui-color-popover');
        const svCanvas = document.getElementById('ui-color-sv');
        const hueCanvas = document.getElementById('ui-color-hue');
        const hexInput = document.getElementById('ui-color-hex');
        const hiddenColor = document.getElementById('ui-theme-color');

        if (customBtn && popover && svCanvas && hueCanvas) {
            const svCtx = svCanvas.getContext('2d');
            const hueCtx = hueCanvas.getContext('2d');
            let hsv = { h: 204, s: 0.94, v: 0.91 };
            let persistTimer = 0;

            const clamp01 = (n) => Math.max(0, Math.min(1, n));
            const hexToHsv = (hex) => {
                let raw = String(hex || '').trim().replace(/^#/, '');
                if (raw.length === 3) raw = raw.split('').map(c => c + c).join('');
                if (!/^[0-9a-f]{6}$/i.test(raw)) return { h: 204, s: 0.94, v: 0.91 };
                const r = parseInt(raw.slice(0, 2), 16) / 255;
                const g = parseInt(raw.slice(2, 4), 16) / 255;
                const b = parseInt(raw.slice(4, 6), 16) / 255;
                const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
                let h = 0;
                if (d !== 0) {
                    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
                    else if (max === g) h = ((b - r) / d + 2) * 60;
                    else h = ((r - g) / d + 4) * 60;
                }
                return { h, s: max === 0 ? 0 : d / max, v: max };
            };
            const hsvToHex = ({ h, s, v }) => {
                const c = v * s;
                const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
                const m = v - c;
                let r = 0, g = 0, b = 0;
                if (h < 60) { r = c; g = x; }
                else if (h < 120) { r = x; g = c; }
                else if (h < 180) { g = c; b = x; }
                else if (h < 240) { g = x; b = c; }
                else if (h < 300) { r = x; b = c; }
                else { r = c; b = x; }
                const toHex = (n) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
                return '#' + toHex(r) + toHex(g) + toHex(b);
            };
            const drawHue = () => {
                const w = hueCanvas.width, h = hueCanvas.height;
                const grad = hueCtx.createLinearGradient(0, 0, w, 0);
                for (let i = 0; i <= 6; i++) grad.addColorStop(i / 6, `hsl(${i * 60}, 100%, 50%)`);
                hueCtx.fillStyle = grad;
                hueCtx.fillRect(0, 0, w, h);
                const x = (hsv.h / 360) * w;
                hueCtx.strokeStyle = '#ffffff';
                hueCtx.lineWidth = 2;
                hueCtx.beginPath();
                hueCtx.roundRect(Math.max(2, Math.min(w - 6, x - 3)), 1, 6, h - 2, 3);
                hueCtx.stroke();
            };
            const drawSv = () => {
                const w = svCanvas.width, h = svCanvas.height;
                svCtx.fillStyle = `hsl(${hsv.h}, 100%, 50%)`;
                svCtx.fillRect(0, 0, w, h);
                const white = svCtx.createLinearGradient(0, 0, w, 0);
                white.addColorStop(0, '#fff');
                white.addColorStop(1, 'rgba(255,255,255,0)');
                svCtx.fillStyle = white;
                svCtx.fillRect(0, 0, w, h);
                const black = svCtx.createLinearGradient(0, 0, 0, h);
                black.addColorStop(0, 'rgba(0,0,0,0)');
                black.addColorStop(1, '#000');
                svCtx.fillStyle = black;
                svCtx.fillRect(0, 0, w, h);
                const x = hsv.s * w, y = (1 - hsv.v) * h;
                svCtx.beginPath();
                svCtx.arc(x, y, 7, 0, Math.PI * 2);
                svCtx.strokeStyle = '#ffffff';
                svCtx.lineWidth = 2.5;
                svCtx.stroke();
                svCtx.beginPath();
                svCtx.arc(x, y, 8.2, 0, Math.PI * 2);
                svCtx.strokeStyle = 'rgba(0,0,0,0.28)';
                svCtx.lineWidth = 1;
                svCtx.stroke();
            };
            const commitColor = (hex) => {
                if (hiddenColor) hiddenColor.value = hex;
                applyTheme({ color: hex });
                clearTimeout(persistTimer);
                persistTimer = setTimeout(() => { persistTheme({ color: hex }).catch(() => {}); }, 120);
            };
            const syncFromHsv = () => {
                drawHue();
                drawSv();
                commitColor(hsvToHex(hsv));
            };
            const bindCanvasDrag = (canvas, onPoint) => {
                const handle = (e) => {
                    const rect = canvas.getBoundingClientRect();
                    onPoint(clamp01((e.clientX - rect.left) / rect.width), clamp01((e.clientY - rect.top) / rect.height));
                };
                canvas.addEventListener('pointerdown', (e) => {
                    canvas.setPointerCapture(e.pointerId);
                    handle(e);
                });
                canvas.addEventListener('pointermove', (e) => {
                    if (canvas.hasPointerCapture(e.pointerId)) handle(e);
                });
            };
            bindCanvasDrag(svCanvas, (x, y) => { hsv.s = x; hsv.v = 1 - y; syncFromHsv(); });
            bindCanvasDrag(hueCanvas, (x) => { hsv.h = x * 360; syncFromHsv(); });

            hexInput?.addEventListener('input', () => {
                const val = hexInput.value.trim();
                if (/^#[0-9a-f]{6}$/i.test(val)) {
                    hsv = hexToHsv(val);
                    drawHue();
                    drawSv();
                    commitColor(val.toLowerCase());
                }
            });

            const closePopover = () => {
                if (popover.hidden) return;
                popover.hidden = true;
                customBtn.setAttribute('aria-expanded', 'false');
            };
            const openPopover = () => {
                hsv = hexToHsv(_currentSourceColor);
                popover.hidden = false;
                customBtn.setAttribute('aria-expanded', 'true');
                drawHue();
                drawSv();
                window.NjuLiquidGlass?.refresh();
            };
            customBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                popover.hidden ? openPopover() : closePopover();
            });
            document.addEventListener('pointerdown', (e) => {
                if (!popover.hidden && !popover.contains(e.target) && !customBtn.contains(e.target)) closePopover();
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && !popover.hidden) { closePopover(); customBtn.focus(); }
            });
        }

        // Font dropdown
        const fontDropdown = NjuDropdown.getById('ui-font-family');
        if (fontDropdown) {
            fontDropdown.onChange(async (val) => {
                applyFont(val);
                await persistFont(val);
            });
        }

        // Seasonal color toggle
        const seasonalToggle = document.getElementById('ui-seasonal-color');
        if (seasonalToggle) {
            seasonalToggle.addEventListener('change', async () => {
                await uiStorage.set({ [SEASONAL_COLOR_KEY]: seasonalToggle.checked });
            });
        }
    };

    bindPersonalize();

    // ============================================================
    // 6. Data Loading
    // ============================================================

    const KEYS = [
        'common-name', 'student_id', 'login_pass',
        'login_autofill',
        'course_major', 'course_pref', 'course_api_url', 'course_api_key', 'course_model',
        'NJU_CAMPUS', 'NJU_CONFLICT', 'NJU_PIN_FAV',
        'NJU_SORT_MODE', 'NJU_FILTER_CONFLICT', 'NJU_FILTER_FULL', 'NJU_FILTER_CAMPUS',
        'NJU_SCHEDULE',
        'seatable_last_sync',
        'toggle-eval', 'eval_api_url', 'eval_api_key', 'eval_model',
        'toggle-spoc-redirect',
        'toggle-lms',
        'lms_video_remove_restrict', 'lms_video_autojump',
        'lms_dl_default_all', 'lms_dl_show_checkbox', 'lms_dl_concurrency',
        'toggle-seec-workpanel', 'toggle-selearning', 'toggle-ehall'
    ];

    Promise.all([
        uiStorage.get(UI_KEYS),
        chrome.storage.local.get(KEYS)
    ]).then(([uiData, data]) => {
        applyTheme({ color: uiData.ui_theme_color || '#0ea5e9' });
        applyFont(uiData.ui_font_family || 'google-sans-flex');

        const setVal = (id, val, defaultVal = '') => {
            const el = document.getElementById(id);
            if (!el) return;
            // Custom dropdown
            if (el.classList.contains('nju-dropdown') && el._njuDropdown) {
                el._njuDropdown.setValue((val !== undefined && val !== null) ? val : defaultVal, true);
                return;
            }
            // Native input/select/textarea
            el.value = (val !== undefined && val !== null) ? val : defaultVal;
        };
        const setCheck = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.checked = val === true;
        };
        const setCheckDefaultOn = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.checked = val !== false;
        };
        const setCheckDefault = (id, val, defaultVal) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.checked = val === undefined || val === null ? defaultVal : val === true;
        };

        setCheck('ui-seasonal-color', uiData[SEASONAL_COLOR_KEY]);

        setVal('common-name', data['common-name']);
        setVal('common-id', data.student_id);
        const updateSecretStatus = (id, saved, label) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.textContent = saved ? label : '未配置';
            el.classList.toggle('is-saved', Boolean(saved));
        };
        updateSecretStatus('common-pwd-status', Boolean(data.login_pass), '已保存密码（留空不变，输入将覆盖）');

        setCheck('login-autofill', data.login_autofill);

        setVal('course-major', data.course_major);
        setVal('course-pref', data.course_pref);
        setVal('course-api-url', data.course_api_url);
        updateSecretStatus('course-api-key-status', Boolean(data.course_api_key), '已保存密钥（留空不变，输入将覆盖）');
        setVal('course-model', data.course_model);

        setVal('course-my-campus', data.NJU_CAMPUS, 'XL');
        setCheckDefault('course-conflict-check', data.NJU_CONFLICT, true);
        setCheckDefault('course-pin-fav', data.NJU_PIN_FAV, true);
        setCheckDefault('course-use-own-ai', data.NJU_USE_OWN_AI, false);

        setVal('course-sort-mode', data.NJU_SORT_MODE, 'none');
        setCheckDefault('course-filter-conflict', data.NJU_FILTER_CONFLICT, false);
        setCheckDefault('course-filter-full', data.NJU_FILTER_FULL, false);
        setCheckDefault('course-filter-campus', data.NJU_FILTER_CAMPUS, false);
        // 自用AI配置折叠
        (() => {
            const ownAiToggle = document.getElementById('course-use-own-ai');
            const ownAiConfig = document.getElementById('course-own-ai-config');
            if (ownAiToggle && ownAiConfig) {
                const syncOwnAi = () => { ownAiConfig.style.display = ownAiToggle.checked ? '' : 'none'; };
                syncOwnAi();
                ownAiToggle.addEventListener('change', syncOwnAi);
            }
        })();


        setCheckDefaultOn('toggle-eval', data['toggle-eval']);
        setCheckDefaultOn('toggle-spoc-redirect', data['toggle-spoc-redirect']);
        // eval AI 字段已移除，保留读取以兼容旧数据（字段可选）
        setVal('eval-api-url', data.eval_api_url);
        // Legacy eval_api_key is write-only and never echoed back to the DOM.
        setVal('eval-model', data.eval_model);

        setCheckDefaultOn('toggle-lms', data['toggle-lms']);
        // LMS 子配置折叠
        (() => {
            const lmsToggle = document.getElementById('toggle-lms');
            const lmsSubConfig = document.getElementById('lms-sub-config');
            if (lmsToggle && lmsSubConfig) {
                const syncLms = () => { lmsSubConfig.style.display = lmsToggle.checked ? '' : 'none'; };
                syncLms();
                lmsToggle.addEventListener('change', syncLms);
            }
        })();

        setCheckDefault('lms-video-remove-restrict', data.lms_video_remove_restrict, true);
        setCheckDefault('lms-video-autojump', data.lms_video_autojump, false);
        setVal('lms-dl-concurrency', data.lms_dl_concurrency, 10);
        setCheckDefault('lms-dl-default-all', data.lms_dl_default_all, false);
        setCheckDefault('lms-dl-show-checkbox', data.lms_dl_show_checkbox, true);
        setCheckDefaultOn('toggle-seec-workpanel', data['toggle-seec-workpanel']);
        setCheckDefaultOn('toggle-selearning', data['toggle-selearning']);
        setCheckDefaultOn('toggle-ehall', data['toggle-ehall']);

        // Initialize ripples after DOM is fully rendered
        initRipples();
    });

    // ============================================================
    // 7. Data Saving
    // ============================================================

    document.getElementById('save-all-btn').addEventListener('click', () => {
        const btn = document.getElementById('save-all-btn');
        const originalText = btn.innerText;
        const valueOf = (id) => document.getElementById(id)?.value?.trim() || '';
        const checkedOf = (id) => document.getElementById(id)?.checked === true;

        const concurrency = document.getElementById('lms-dl-concurrency');
        if (!concurrency.checkValidity()) {
            alert('最大并发量请输入 1 到 100 的整数');
            concurrency.focus();
            return;
        }
        btn.innerText = '正在保存...';
        btn.disabled = true;
        btn.classList.add('saving');

        const config = {
            'common-name': document.getElementById('common-name').value.trim(),
            'student_id': document.getElementById('common-id').value.trim(),
            // login_pass handled below in write-only mode
            'login_autofill': document.getElementById('login-autofill').checked,
            'course_major': valueOf('course-major'),
            'course_pref': valueOf('course-pref'),
            'course_api_url': valueOf('course-api-url'),
            // course_api_key handled below in write-only mode
            'course_model': valueOf('course-model'),
            'NJU_CAMPUS': NjuDropdown.getById('course-my-campus')?.getValue() || 'XL',
            'NJU_CONFLICT': checkedOf('course-conflict-check'),
            'NJU_PIN_FAV': checkedOf('course-pin-fav'),
            'NJU_USE_OWN_AI': checkedOf('course-use-own-ai'),
            'NJU_SORT_MODE': NjuDropdown.getById('course-sort-mode')?.getValue() || 'none',
            'NJU_FILTER_CONFLICT': checkedOf('course-filter-conflict'),
            'NJU_FILTER_FULL': checkedOf('course-filter-full'),
            'NJU_FILTER_CAMPUS': checkedOf('course-filter-campus'),
            'toggle-eval': checkedOf('toggle-eval'),
            'toggle-spoc-redirect': checkedOf('toggle-spoc-redirect'),
            'eval_api_url': document.getElementById('eval-api-url')?.value?.trim() || '',
            // eval_api_key preserved unless explicitly entered
            'eval_model': document.getElementById('eval-model')?.value?.trim() || '',
            'toggle-lms': checkedOf('toggle-lms'),
            'lms_video_remove_restrict': checkedOf('lms-video-remove-restrict'),
            'lms_video_autojump': checkedOf('lms-video-autojump'),
            'lms_dl_concurrency': concurrency.valueAsNumber,
            'lms_dl_default_all': checkedOf('lms-dl-default-all'),
            'lms_dl_show_checkbox': checkedOf('lms-dl-show-checkbox'),
            'toggle-seec-workpanel': checkedOf('toggle-seec-workpanel'),
            'toggle-selearning': checkedOf('toggle-selearning'),
            'toggle-ehall': checkedOf('toggle-ehall')
        };

        config.login_user = config.student_id;
        const newPwd = valueOf('common-pwd');
        const newCourseKey = valueOf('course-api-key');
        const newEvalKey = document.getElementById('eval-api-key')?.value?.trim() || '';
        if (newPwd) config.login_pass = newPwd;
        if (newCourseKey) config.course_api_key = newCourseKey;
        if (newEvalKey) config.eval_api_key = newEvalKey;
        const resetSecretInput = (inputId, statusId, label) => {
            const input = document.getElementById(inputId);
            if (input) { input.value = ''; input.type = 'password'; }
            const toggle = document.querySelector(`[data-toggle-pw="${inputId}"]`);
            if (toggle) { toggle.innerHTML = EYE_OPEN_SVG; toggle.setAttribute('aria-pressed', 'false'); toggle.setAttribute('aria-label', '显示密码'); }
            const status = document.getElementById(statusId);
            if (status) { status.textContent = label; status.classList.add('is-saved'); }
        };

        const primaryColor = _currentSourceColor;

        const uiConfig = {
            ui_theme_color: primaryColor,
            ui_theme_mode: 'light',
            [MATERIAL_MODE_KEY]: 'liquid-glass',
            ui_font_family: document.documentElement.getAttribute('data-font') || 'google-sans-flex',
            [SEASONAL_COLOR_KEY]: checkedOf('ui-seasonal-color')
        };

        chrome.storage.local.set(config, () => {
            if (newPwd) resetSecretInput('common-pwd', 'common-pwd-status', '已保存密码（留空不变，输入将覆盖）');
            if (newCourseKey) resetSecretInput('course-api-key', 'course-api-key-status', '已保存密钥（留空不变，输入将覆盖）');
            uiStorage.set(uiConfig, () => {
                setTimeout(() => {
                    btn.innerText = '配置已同步 ✓';
                    btn.disabled = false;
                    btn.classList.remove('saving');
                    setTimeout(() => {
                        btn.innerText = originalText;
                    }, 1500);
                }, 500);
            });
        });
    });

    // ============================================================
    // 8. Red-black course guide
    // ============================================================
    const redBlackButton = document.getElementById('btn-open-red-black');
    if (redBlackButton) {
        redBlackButton.addEventListener('click', () => {
            chrome.tabs.create({ url: chrome.runtime.getURL('red-black/index.html') });
        });
    }

    // ============================================================
    // 9. options_goto: auto-navigate from floating island button
    // ============================================================
    chrome.storage.local.get(['options_goto'], (data) => {
        if (data.options_goto) {
            switchSection(data.options_goto);
            chrome.storage.local.remove(['options_goto']);
        }
    });

    // ============================================================
    // 10. Init course module (legacy schedule helpers, when present)
    // ============================================================
    if (typeof initCourseModule === 'function') {
        initCourseModule();
    }

    if (typeof initPortalModule === 'function') {
        initPortalModule();
    }

    // 11. About modals
    // ============================================================
    const aiTutorialBtn = document.getElementById('btn-ai-config-tutorial');
    if (aiTutorialBtn) {
        aiTutorialBtn.onclick = () => {
            const template = document.getElementById('ai-config-tutorial-template');
            NjuModal.open('AI 配置教程', template?.innerHTML || '<p>暂无教程内容。</p>');
        };
    }

    const privacyBtn = document.getElementById('btn-privacy-policy');
    if (privacyBtn) {
        privacyBtn.onclick = () => {
            const privacyHtml = `
                <div style="color:#44474F;font-size:14px;line-height:1.8;">
                    <p style="margin-top:0;"><strong style="color:#1A1B21;font-size:16px;">数据收集与使用</strong></p>
                    <p>本插件<strong>不收集、不存储、不上传</strong>任何用户个人数据至开发者服务器。所有配置信息（包括学号、密码、API Key、课表数据、课程评价等）均<strong>仅存储于您本地浏览器的 Chrome Storage 中</strong>，开发者无法访问这些数据。</p>

                    <p style="margin-top:20px;"><strong style="color:#1A1B21;font-size:16px;">第三方 AI 服务</strong></p>
                    <p>当您使用选课助手的 AI 分析功能时，插件会将相关请求数据（如课程信息等）发送至<strong>您自行配置</strong>的第三方 AI 服务提供商（如 SiliconFlow、OpenAI、智谱 AI 等）。这些请求<strong>直接由您的浏览器发送至对应 API 地址</strong>，不经过开发者服务器。请参阅对应服务提供商的隐私政策以了解其数据处理方式。</p>

                    <p style="margin-top:20px;"><strong style="color:#1A1B21;font-size:16px;">消息订阅</strong></p>
                    <p>仅支持发送到您自己的 Resend 注册邮箱。API Key 保存在本地，仅向 Resend 官方接口发送用于鉴权；确认发送时，邮件主题、正文、本人邮箱和预约时间会直接交给 Resend，不经过开发者服务器。草稿保存在本地，发送成功后清理；预约和投递状态可在 Resend 控制台管理。</p>
                    <p style="margin-top:20px;"><strong style="color:#1A1B21;font-size:16px;">权限使用说明</strong></p>
                    <p><code style="background:#E8E8EF;padding:1px 6px;border-radius:4px;font-size:13px;">contextMenus</code> — 用于选中文字后的消息订阅入口；访问 <code style="background:#E8E8EF;padding:1px 6px;border-radius:4px;font-size:13px;">api.resend.com</code> 用于发送本人邮件。</p>
                    <p><code style="background:#E8E8EF;padding:1px 6px;border-radius:4px;font-size:13px;">storage</code> — 用于在本地保存您的配置信息、课表数据和课程评价。</p>
                    <p><code style="background:#E8E8EF;padding:1px 6px;border-radius:4px;font-size:13px;">declarativeNetRequest</code> — 用于移除向 NJU 系统发起的请求中的 Origin/Referer 头部，避免 CORS 拦截，确保自动登录和课程评价同步等功能正常运作。</p>
                    <p><code style="background:#E8E8EF;padding:1px 6px;border-radius:4px;font-size:13px;">host_permissions</code> — 用于访问南大相关系统（统一认证、教务系统、LMS、SEEC 等）以提供自动登录、课表同步、LMS 增强等核心功能，以及访问您配置的 AI API 地址以提供 AI 辅助功能。</p>

                    <p style="margin-top:20px;"><strong style="color:#1A1B21;font-size:16px;">您的权利</strong></p>
                    <p>您可以随时在插件设置页面查看、修改或清除所有存储的数据。卸载插件将自动清除所有本地存储数据。如对隐私政策有任何疑问，请通过下方联系方式与开发者联系。</p>

                    <p style="margin-top:20px;"><strong style="color:#1A1B21;font-size:16px;">政策更新</strong></p>
                    <p>本隐私政策可能随插件功能更新而调整，最新版本将在插件设置页面中同步更新。建议您定期查看。</p>
                </div>
            `;
            NjuModal.open('隐私政策', privacyHtml);
        };
    }

});
