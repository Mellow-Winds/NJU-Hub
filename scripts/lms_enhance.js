/**
 * scripts/lms_enhance.js
 *
 * 目标页面: lms.nju.edu.cn/* (智汇南雍 LMS 平台)
 * 功能概述: LMS 平台增强 — 视频限制解除、自动连播、课件批量下载
 * 触发方式: 页面加载时自动注入
 * 依赖模块: 无
 *
 * 详细说明:
 * 1. 视频增强：解除播放限制（进度条拖拽、倍速），支持自动连播下一集
 * 2. 课件下载：注入浮动下载球，默认全选文件 + 显示 checkbox 选择框
 * 3. 主题跟随：从 chrome.storage.sync 读取 ui_theme_color 作为主题色
 * 4. 配置管理：读取 lms_video_* 和 lms_dl_* 系列开关，各功能可独立启停
 */

(function() {
    'use strict';

    // 1. 读取插件的总开关
    chrome.storage.local.get(['toggle-lms'], (result) => {
        // 如果开关关闭，直接退出，不注入任何代码
        if (result['toggle-lms'] === false) return;

        console.log('[NJU-Hub] LMS Engine Starting...');

        // LMS 配置已迁移到 Options 页统一管理：
        // - 主题色：跟随 options 的 ui_theme_color
        // - 背景模糊/透明度：固定为当前默认值（不再允许页面内自定义）
        // - 下载/视频开关：从 chrome.storage.local 读取

        const DEFAULT_CONFIG = {
            video: { autoJump: false, removeRestrictions: true },
            download: { defaultSelectAll: false, showCheckbox: true },
            appearance: { opacity: 0.85, blur: 10, radius: 14 }
        };

        let Config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));

        const loadConfig = async () => {
            const [data, syncData] = await Promise.all([
                chrome.storage.local.get([
                    'lms_video_autojump', 'lms_video_remove_restrict',
                    'lms_dl_default_all', 'lms_dl_show_checkbox', 'lms_dl_concurrency', 'lms_dl_mode'
                ]),
                chrome.storage.sync.get(['ui_theme_color'])
            ]);

            if (typeof data.lms_video_autojump === 'boolean') Config.video.autoJump = data.lms_video_autojump;
            if (typeof data.lms_video_remove_restrict === 'boolean') Config.video.removeRestrictions = data.lms_video_remove_restrict;
            const limit = data.lms_dl_concurrency;
            Config.download.limit = Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : 10;
            Config.download.mode = data.lms_dl_mode === 'old' ? 'old' : 'new';
            if (typeof data.lms_dl_default_all === 'boolean') Config.download.defaultSelectAll = data.lms_dl_default_all;
            if (typeof data.lms_dl_show_checkbox === 'boolean') Config.download.showCheckbox = data.lms_dl_show_checkbox;

            const themeColor = typeof syncData.ui_theme_color === 'string' && syncData.ui_theme_color.trim() ? syncData.ui_theme_color.trim() : '#0ea5e9';
            return { themeColor };
        };

    // ==========================================
    // 2. 动画引擎与辅助函数
    // ==========================================

    const gracefulClose = (maskElement) => {
        if (!maskElement) return;
        maskElement.classList.add('lms-closing');
        const panel = maskElement.querySelector('.lms-panel');
        if(panel) panel.classList.add('lms-closing');
        document.body.style.overflow = '';
        setTimeout(() => { maskElement.remove(); }, 280);
    };

    const toggleScrollLock = (isLocked) => {
        document.body.style.overflow = isLocked ? 'hidden' : '';
    };

    const updateThemeVariables = (themeColor) => {
        const root = document.documentElement;
        const hexToRgb = (hex) => {
            const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
            return result ? `${parseInt(result[1], 16)}, ${parseInt(result[2], 16)}, ${parseInt(result[3], 16)}` : '0, 123, 255';
        };
        const rgb = hexToRgb(themeColor);

        root.style.setProperty('--lms-main', themeColor);
        root.style.setProperty('--lms-rgb', rgb);
        root.style.setProperty('--lms-panel-bg', `rgba(255, 255, 255, ${Config.appearance.opacity})`);
        root.style.setProperty('--lms-blur', `${Config.appearance.blur}px`);
        root.style.setProperty('--lms-radius', `${Config.appearance.radius}px`);
    };

    const updateSliderFill = (input) => {
        const val = (input.value - input.min) / (input.max - input.min) * 100;
        input.style.background = `linear-gradient(to right, var(--lms-main) ${val}%, #e5e5e5 ${val}%)`;
    };

    const injectStyles = () => {
        const css = `
            :root {
                --lms-main: #007bff;
                --lms-green: #28BD6E;
                --lms-shadow: 0 12px 40px rgba(0,0,0,0.12);
                --lms-radius: 14px;
                --lms-panel-bg: rgba(255, 255, 255, 0.85);
                --lms-blur: 10px;
                --lms-ease: cubic-bezier(0.25, 0.8, 0.25, 1);
                --lms-spring: cubic-bezier(0.175, 0.885, 0.32, 1.275);
                --lms-color-trans: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease, box-shadow 0.4s ease;
            }

            .lms-ios-switch { appearance: none; -webkit-appearance: none; width: 50px; height: 30px; background: #e9e9ea; border-radius: 20px; position: relative; cursor: pointer; outline: none; transition: background 0.3s var(--lms-ease), var(--lms-color-trans); flex-shrink: 0; }
            .lms-ios-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 26px; height: 26px; border-radius: 50%; background: white; box-shadow: 0 3px 8px rgba(0,0,0,0.15), 0 1px 1px rgba(0,0,0,0.06); transition: transform 0.3s var(--lms-spring); }
            .lms-ios-switch:checked { background: var(--lms-main); }
            .lms-ios-switch:checked::after { transform: translateX(20px); }

            .lms-ios-slider { -webkit-appearance: none; appearance: none; width: 140px; height: 6px; background: #e5e5e5; border-radius: 3px; outline: none; cursor: pointer; transition: background 0.3s ease; }
            .lms-ios-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 22px; height: 22px; border-radius: 50%; background: white; box-shadow: 0 3px 8px rgba(0,0,0,0.2), 0 1px 3px rgba(0,0,0,0.1); transition: transform 0.1s; margin-top: -1px; }
            .lms-ios-slider::-webkit-slider-thumb:active { transform: scale(1.15); }

            .lms-tabs { display: flex; position: relative; background: rgba(0,0,0,0.02); border-bottom: 1px solid rgba(0,0,0,0.06); flex-shrink: 0; overflow: hidden; }
            .lms-tab {
                flex: 1; padding: 14px; text-align: center; cursor: pointer; font-weight: 600; color: #777; transition: color 0.4s var(--lms-ease), transform 0.3s var(--lms-spring); z-index: 1;
            }
            .lms-tab.active { color: var(--lms-main); font-weight: 800; transform: scale(1.05); }
            .lms-tab-line { position: absolute; bottom: 0; left: 0; height: 3px; width: 0; background: var(--lms-main); border-radius: 3px 3px 0 0; transition: left 0.4s var(--lms-spring), width 0.4s var(--lms-spring), background-color 0.4s ease; }

            /* 内容切换动画 */
            .lms-tab-content-anim { animation: lmsContentFadeSlide 0.35s var(--lms-ease) forwards; }
            @keyframes lmsContentFadeSlide { 0% { opacity: 0; transform: translateY(10px); } 100% { opacity: 1; transform: translateY(0); } }

            .lms-opt-row { display: flex; justify-content: space-between; align-items: center; padding: 18px 24px; border-bottom: 1px solid rgba(0,0,0,0.04); }
            .lms-opt-info { flex: 1; padding-right: 20px; }
            .lms-opt-title { font-size: 15px; font-weight: 600; color: #333; }
            .lms-opt-desc { font-size: 13px; color: #888; margin-top: 4px; line-height: 1.4; }

            .color-dot { width: 26px; height: 26px; border-radius: 50%; cursor: pointer; border: 2px solid transparent; transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1); display: inline-block; margin-right: 8px; box-shadow: 0 2px 6px rgba(0,0,0,0.1); }
            .color-dot.selected { border-color: #333; transform: scale(1.2); }
            .lms-input-text { border: 1px solid #ddd; padding: 0 12px; border-radius: 8px; outline: none; font-size: 14px; width: 100%; height: 36px; box-sizing: border-box; background: rgba(255,255,255,0.8); transition: border 0.2s; }
            .lms-input-text:focus { border-color: var(--lms-main); background: white; }

            .nju-lms-inline-dl {
                display: inline-flex; align-items: center; justify-content: center; gap: 4px;
                height: 28px; padding: 0 12px; border-radius: 999px;
                border: 1px solid var(--lms-main); background: #fff; color: var(--lms-main);
                font-size: 12px; font-weight: 600; line-height: 1; cursor: pointer;
                white-space: nowrap; flex-shrink: 0; box-sizing: border-box;
                transition: background-color 150ms ease, opacity 150ms ease, transform 120ms ease;
            }
            .nju-lms-inline-dl:hover:not(:disabled) { background: rgba(var(--lms-rgb), 0.10); }
            .nju-lms-inline-dl:active:not(:disabled) { transform: scale(0.96); }
            .nju-lms-inline-dl:disabled { opacity: 0.6; cursor: wait; }
            .nju-lms-course-teacher-row { display: flex !important; align-items: center; flex-wrap: wrap; gap: 6px; width: 100%; }
            .nju-lms-course-dl { height: 32px; padding: 0 14px; font-size: 13px; margin-left: auto; }
        `;
        const style = document.createElement('style');
        style.textContent = css;
        document.head.appendChild(style);
    };

    function getFileTag(filename) {
        const ext = filename.split('.').pop().toLowerCase();
        let type = 'file';
        if (['pdf'].includes(ext)) type = 'pdf';
        else if (['doc', 'docx', 'wps'].includes(ext)) type = 'doc';
        else if (['ppt', 'pptx', 'dps'].includes(ext)) type = 'ppt';
        else if (['xls', 'xlsx', 'csv'].includes(ext)) type = 'xls';
        else if (['c', 'cpp', 'py', 'java', 'js', 'json'].includes(ext)) type = 'code';
        return `<span class="lms-file-tag tag-${type}">${ext.toUpperCase().substring(0,4)}</span>`;
    }

    const isWorkerPage = new URLSearchParams(location.search).get('njuhub_lms_worker') === '1';

    function runtimeMessage(message) {
        return new Promise((resolve) => {
            chrome.runtime.sendMessage(message, (response) => {
                if (chrome.runtime.lastError) {
                    resolve({ ok: false, error: chrome.runtime.lastError.message });
                    return;
                }
                resolve(response || { ok: false, error: '插件后台没有返回结果' });
            });
        });
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function sanitizeFilename(filename) {
        let safe = String(filename || 'download')
            .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
            .replace(/^[. ]+|[. ]+$/g, '')
            .trim() || 'download';
        if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe)) safe = `_${safe}`;
        return safe;
    }

    function combineAbortSignals(signal, timeoutMs) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
        const onAbort = () => controller.abort(signal.reason);
        if (signal) {
            if (signal.aborted) {
                clearTimeout(timer);
                controller.abort(signal.reason);
                return { signal: controller.signal, cleanup: () => {} };
            }
            signal.addEventListener('abort', onAbort, { once: true });
        }
        const cleanup = () => {
            clearTimeout(timer);
            if (signal) signal.removeEventListener('abort', onAbort);
        };
        return { signal: controller.signal, cleanup };
    }

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[char]));
    }

    function explainDownloadError(reason) {
        const raw = String(reason || '未知错误');
        if (/A listener indicated an asynchronous response|message channel closed/i.test(raw)) {
            return {
                cause: '后台页面通信通道在页面刷新、关闭或扩展重新加载时中断。',
                solution: '请不要关闭下载过程中出现的标签页，刷新 LMS 页面并重新点击下载。',
                technical: raw
            };
        }
        if (/Receiving end does not exist|Could not establish connection/i.test(raw)) {
            return {
                cause: '后台下载页面尚未加载完成，插件暂时找不到接收指令的页面。',
                solution: '请等待 LMS 页面完全加载后重试；如果持续出现，请重新加载扩展。',
                technical: raw
            };
        }
        if (/未捕获到 pdf-viewer|签名地址/i.test(raw)) {
            return {
                cause: '预览页面已打开，但没有捕获到 LMS 生成的临时下载地址。',
                solution: '请确认该文件可以手动预览；若可以，请刷新扩展后重试。',
                technical: raw
            };
        }
        if (/服务器拒绝了直接下载|权限不足|无权访问|HTTP 401|HTTP 403/i.test(raw)) {
            return {
                cause: '文件列表可以访问，但当前课程不允许直接下载文件内容。',
                solution: '插件已尝试使用预览授权链路；请确认你能在 LMS 中打开该文件预览。',
                technical: raw
            };
        }
        if (/活动页面加载超时|等待页面元素超时/i.test(raw)) {
            return {
                cause: '对应课件页面在规定时间内没有加载出文件内容。',
                solution: '请检查 LMS 网络连接，等待课程页面完全加载后重试。',
                technical: raw
            };
        }
        return {
            cause: raw,
            solution: '请刷新 LMS 页面和扩展后重试；如果仍失败，请保留此错误信息。',
            technical: raw
        };
    }

    function isLikelyErrorText(text) {
        return /权限不足|无法下载|无权访问|没有权限|未登录|登录后访问|access denied|forbidden|permission denied/i.test(text || '');
    }

    async function classifyFileResponse(response, expectedName) {
        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        const blob = await response.blob();
        if (!blob.size) return { ok: false, reason: '响应为空' };

        const headerBytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
        const headerText = new TextDecoder().decode(headerBytes);
        const textual = contentType.startsWith('text/') || contentType.includes('json') || contentType.includes('javascript');
        const textualPreview = textual ? await blob.slice(0, 1200).text().catch(() => '') : '';
        const looksHtml = contentType.includes('text/html') || /^\s*<(?:!doctype|html|head|body)/i.test(headerText) || /^\s*<(?:!doctype|html|head|body)/i.test(textualPreview);
        const looksJson = contentType.includes('json') || /^\s*[\[{]/.test(headerText) || /^\s*[\[{]/.test(textualPreview);
        if (looksHtml || looksJson) {
            const preview = textualPreview || await blob.slice(0, 1200).text().catch(() => '');
            return { ok: false, reason: isLikelyErrorText(preview) ? '服务器拒绝了直接下载' : '响应不是文件', blob };
        }
        if (isLikelyErrorText(headerText) || isLikelyErrorText(textualPreview)) return { ok: false, reason: '服务器拒绝了直接下载', blob };

        const ext = String(expectedName || '').split('.').pop().toLowerCase();
        const signatures = {
            pdf: headerText.startsWith('%PDF-'),
            png: headerBytes[0] === 0x89 && headerBytes[1] === 0x50 && headerBytes[2] === 0x4e && headerBytes[3] === 0x47,
            jpg: headerBytes[0] === 0xff && headerBytes[1] === 0xd8,
            jpeg: headerBytes[0] === 0xff && headerBytes[1] === 0xd8,
            zip: headerBytes[0] === 0x50 && headerBytes[1] === 0x4b
        };
        if (/^(docx|xlsx|pptx)$/.test(ext) && !signatures.zip) return { ok: false, reason: '文件内容与扩展名不匹配' };
        if (signatures[ext] === false) return { ok: false, reason: '文件内容与扩展名不匹配', blob };
        return { ok: true, blob };
    }

    function triggerBlobDownload(blob, filename) {
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = sanitizeFilename(filename);
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    }

    function extractPreviewFileUrl(viewerUrl) {
        let outer;
        try { outer = new URL(viewerUrl, location.href); } catch (_) { return null; }
        const raw = outer.searchParams.get('file');
        if (!raw) return null;

        let candidate = raw;
        for (let i = 0; i < 2; i += 1) {
            try {
                const decoded = decodeURIComponent(candidate);
                if (decoded === candidate) break;
                candidate = decoded;
            } catch (_) { break; }
        }

        let media;
        try { media = new URL(candidate, location.href); } catch (_) { return null; }
        if (media.protocol !== 'https:' || !['lms.nju.edu.cn', 'lms-media.nju.edu.cn'].includes(media.hostname)) return null;
        return media.href;
    }

    function getPreviewUrlsFromPerformance() {
        const urls = new Set();
        const entries = performance.getEntriesByType('resource').map(entry => entry.name);
        for (const url of entries) {
            if (!/pdf-viewer|note-bene/i.test(url)) continue;
            const extracted = extractPreviewFileUrl(url);
            if (extracted) urls.add(extracted);
        }
        return urls;
    }

    function getPreviewUrlsFromDom() {
        const urls = new Set();
        const elements = document.querySelectorAll('iframe[src], embed[src], object[data], a[href], [data-url]');
        for (const element of elements) {
            const raw = element.getAttribute('src') || element.getAttribute('data') || element.getAttribute('href') || element.getAttribute('data-url');
            if (!raw || !/pdf-viewer|note-bene/i.test(raw)) continue;
            const extracted = extractPreviewFileUrl(raw);
            if (extracted) urls.add(extracted);
        }
        return urls;
    }

    function collectPreviewUrls() {
        return new Set([
            ...getPreviewUrlsFromPerformance(),
            ...getPreviewUrlsFromDom()
        ]);
    }

    function getFreshPreviewUrl(before) {
        const current = collectPreviewUrls();
        for (const url of current) {
            if (!before.has(url)) return url;
        }
        return null;
    }

    // ==========================================
    // 3. 逻辑引擎
    // ==========================================
    const Logic = {
        async init() {
            if (isWorkerPage) {
                this.initWorker();
                return;
            }
            // --- 关键：单例运行检测，防止iframe中重复按钮 ---
            if (window.self !== window.top) return;
            if (document.getElementById('lms-dl-ball-cont')) return;

            const { themeColor } = await loadConfig();
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area !== 'local') return;
                const value = changes.lms_dl_concurrency?.newValue;
                if (changes.lms_dl_concurrency) Config.download.limit = Number.isInteger(value) && value >= 1 && value <= 100 ? value : 10;
                if (changes.lms_dl_mode) Config.download.mode = changes.lms_dl_mode.newValue === 'old' ? 'old' : 'new';
            });
            injectStyles();
            updateThemeVariables(themeColor);

            this.renderDownloadBall();
            this.installDomHooks();
            this.startMonitor();
        },

        DL_ICON: '<svg width="48" height="48" viewBox="0 0 24 24" style="display:block"><path fill="currentColor" d="M5 20h14v-2H5v2zM19 9h-4V3H9v6H5l7 7 7-7z"/></svg>',

        renderDownloadBall() {
            if (!location.pathname.includes('/course/')) return;
            const container = document.createElement('div');
            container.id = 'lms-dl-ball-cont';
            container.className = 'lms-ball-cont-fixed';
            container.innerHTML = `<div class="lms-circle-ball lms-ball-green" id="ball-dl">${this.DL_ICON}</div>`;
            container.onclick = () => this.fetchResources();
            document.body.appendChild(container);
        },
        async tryLegacyDownload(file, signal) {
            // The legacy blob endpoint can return a cached PDF unrelated to the
            // requested uploadId. Since it is still a valid PDF, the signature
            // check below cannot detect the mismatch. Resolve PDFs through the
            // activity preview, which is tied to the selected file instead.
            if (/\.pdf$/i.test(file.name)) {
                return { ok: false, reason: 'PDF 使用预览授权链路下载' };
            }

            const url = `${file.legacyUrl}${file.legacyUrl.includes('?') ? '&' : '?'}preview=true`;
            try {
                const response = await fetch(url, {
                    signal, credentials: 'same-origin',
                    redirect: 'follow',
                    cache: 'no-store',
                    headers: { 'X-Requested-With': 'XMLHttpRequest' }
                });
                const finalUrl = response.url || '';
                if (/authserver|login/i.test(finalUrl)) return { ok: false, reason: '重定向到了登录页' };
                if (!response.ok) return { ok: false, reason: `HTTP ${response.status}` };

                const result = await classifyFileResponse(response, file.name);
                if (!result.ok) return result;
                if (signal?.aborted) return { ok: false, reason: '已停止' };
                triggerBlobDownload(result.blob, file.name);
                return { ok: true, method: 'legacy' };
            } catch (error) {
                return { ok: false, reason: error?.message || '旧接口请求失败' };
            }
        },
        courseFilesCache: null,

        async fetchCourseFiles(courseId, forceRefresh = false) {
            const now = Date.now();
            if (!forceRefresh && this.courseFilesCache && this.courseFilesCache.courseId === courseId && (now - this.courseFilesCache.fetchedAt) < 60000) {
                return this.courseFilesCache.files;
            }
            const res = await fetch(`/api/courses/${courseId}/activities?sub_course_id=0`, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
            if (!res.ok) throw new Error(`活动列表请求失败 (${res.status})`);
            const data = await res.json();
            const files = [];
            data.activities?.forEach(act => act.uploads?.forEach(u => {
                const uploadId = u.id ?? u.file_id ?? u.upload_id;
                if (uploadId == null || !u.name) return;
                files.push({
                    name: u.name,
                    uploadId,
                    referenceId: u.reference_id,
                    activityId: act.id ?? act.activity_id,
                    legacyUrl: `/api/uploads/${uploadId}/blob`
                });
            }));
            this.courseFilesCache = { courseId, files, fetchedAt: now };
            return files;
        },

        // referenceId 属于当前活动附件，不能用上传记录的 uploadId 替代。
        async authorizePdf(file, signal) {
            const params = new URLSearchParams({ preview: 'true', refer_id: file.activityId, refer_type: 'learning_activity' });
            const path = `/api/uploads/reference/document/${encodeURIComponent(file.referenceId)}/url?${params}`;
            const { signal: combinedSignal, cleanup } = combineAbortSignals(signal, 10000);
            let response;
            try {
                response = await fetch(path, {
                    cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' },
                    signal: combinedSignal
                });
            } finally {
                cleanup();
            }
            if (response.status === 429) return { limited: true, reason: '请求过于频繁，请稍后重试' };
            if ([401, 403].includes(response.status) || /authserver|login/i.test(response.url)) {
                return { reason: '请检查登录状态和文件权限' };
            }
            if (!response.ok) return null;
            const { url } = await response.json();
            if (!url) return null;
            const target = new URL(url, location.href);
            if (!['https://lms.nju.edu.cn', 'https://lms-media.nju.edu.cn'].includes(target.origin)
                || target.username || target.password) return null;
            return { url: target.href };
        },

        async submitFile(file, url, method, signal) {
            // 文档预览可能是转换后的 PDF，也可能是原始 Office 二进制：先检测真实文件头再决定扩展名。
            if (/\.(docx?|pptx?|xlsx?)$/i.test(file.name)) {
                const response = await fetch(url, { signal, redirect: 'error' });
                if (!response.ok) return { file, ok: false, reason: `HTTP ${response.status}` };
                const blob = await response.blob();
                if (!blob.size) return { file, ok: false, reason: '响应为空' };
                const headerBytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
                const headerText = new TextDecoder().decode(headerBytes);
                const isPdf = headerText.startsWith('%PDF-');
                const isZipOffice = headerBytes[0] === 0x50 && headerBytes[1] === 0x4b && /\.(docx|pptx|xlsx)$/i.test(file.name);
                const isOleOffice = headerBytes[0] === 0xd0 && headerBytes[1] === 0xcf && headerBytes[2] === 0x11 && headerBytes[3] === 0xe0 && /\.(doc|ppt|xls)$/i.test(file.name);
                if (!isPdf && !isZipOffice && !isOleOffice) {
                    const checked = await classifyFileResponse(new Response(blob, { headers: response.headers }), file.name);
                    return { file, ok: false, reason: checked.ok ? '文件内容与扩展名不匹配' : checked.reason };
                }
                const filename = isPdf ? file.name.replace(/\.[^.]+$/, '.pdf') : file.name;
                if (signal?.aborted) return { file, ok: false, reason: '已停止' };
                triggerBlobDownload(blob, filename);
                return { file, ok: true, method, submitted: true };
            }
            const result = await runtimeMessage({ action: 'lmsWorkerDownload', url, filename: sanitizeFilename(file.name) });
            // 后台未回复时也可能已创建任务，提交后禁止自动重复下载。
            if (!result.ok) return { file, ok: false, reason: result.error || '浏览器下载失败' };
            if (!Number.isInteger(result.downloadId)) return { file, ok: true, method, submitted: true };
            const pollDeadline = Date.now() + 180000;
            for (;;) {
                if (signal?.aborted) return { file, ok: false, reason: '已停止' };
                if (Date.now() > pollDeadline) return { file, ok: false, reason: '下载状态轮询超时，请查看浏览器下载记录' };
                const info = await runtimeMessage({ action: 'lmsDownloadState', id: result.downloadId });
                if (!info.ok || info.state === 'interrupted') return { file, ok: false, reason: info.error || '下载中断' };
                if (info.state === 'complete') {
                    if (/text\/html|application\/json/i.test(info.mime)) return { file, ok: false, reason: '响应不是文件' };
                    return { file, ok: true, method };
                }
                await sleep(500);
            }
        },

        async downloadSingleFile(file, courseId, signal) {
            const legacy = await this.tryLegacyDownload(file, signal);
            if (signal?.aborted) return { file, ok: false, reason: '已停止' };
            if (legacy.ok) return { file, ok: true, method: 'legacy' };

            let worker = null;
            try {
                if (!file.activityId) {
                    return { file, ok: false, reason: legacy.reason || '缺少活动页面信息' };
                }
                worker = await runtimeMessage({ action: 'lmsOpenWorker', courseId });
                if (!worker.ok) {
                    return { file, ok: false, reason: worker.error || '无法创建后台标签页' };
                }
                const activityUrl = `https://lms.nju.edu.cn/course/${courseId}/learning-activity?njuhub_lms_worker=1#/${encodeURIComponent(file.activityId)}`;
                const preview = await runtimeMessage({
                    action: 'lmsWorkerResolve',
                    tabId: worker.tabId,
                    activityUrl,
                    file: {
                        name: file.name,
                        uploadId: file.uploadId,
                        referenceId: file.referenceId,
                        activityId: file.activityId
                    }
                });
                if (!preview.ok || !preview.url) {
                    return { file, ok: false, reason: preview.error || legacy.reason || '预览授权地址获取失败' };
                }
                if (signal?.aborted) return { file, ok: false, reason: '已停止' };
                return await this.submitFile(file, preview.url, 'preview', signal);
            } finally {
                if (worker?.ok) await runtimeMessage({ action: 'lmsCloseWorker', tabId: worker.tabId });
            }
        },

        async downloadSingleByFilename(filename, btn) {
            if (this.activeBatch) {
                alert('上一批下载仍在进行，请稍后再试');
                return;
            }
            const courseId = location.pathname.match(/\/course\/(\d+)/)?.[1];
            if (!courseId) {
                alert('无法识别当前课程 ID，请刷新页面后重试。');
                return;
            }
            const activityId = location.hash.match(/^#\/(\d+)/)?.[1] || '';
            const originalText = btn.textContent;
            btn.disabled = true;
            btn.textContent = '下载中...';
            const controller = new AbortController();
            this.activeBatch = controller;
            try {
                const files = await this.fetchCourseFiles(courseId, false);
                const targetName = String(filename || '').trim();
                const lowerName = targetName.toLowerCase();
                const matches = (list) => (
                    list.find(f => f.name === targetName)
                    || list.find(f => f.name.trim().toLowerCase() === lowerName)
                );
                const scoped = activityId ? files.filter(f => String(f.activityId) === String(activityId)) : [];
                const file = matches(scoped) || matches(files);
                if (!file) throw new Error(`未在课程文件列表中找到：${targetName}`);

                const [result] = await this.runDownloads([file], courseId, controller.signal);
                if (!result.ok) throw new Error(result.reason || '下载失败');
                btn.textContent = '已开始';
                setTimeout(() => { btn.textContent = originalText; }, 1500);
            } catch (error) {
                const detail = explainDownloadError(error?.message || error);
                btn.textContent = '下载失败';
                alert(`下载失败：${filename}\n原因：${detail.cause}\n建议：${detail.solution}`);
                setTimeout(() => { btn.textContent = originalText; }, 2200);
            } finally {
                if (this.activeBatch === controller) this.activeBatch = null;
                btn.disabled = false;
            }
        },

        async runDownloads(files, courseId, signal = new AbortController().signal, progress = () => {}) {
            const results = [];
            let next = 0, failures = 0, attempts = 0, consecutive = 0, limited = false;
            let fallback = Config.download.mode === 'old';
            let serial = Promise.resolve();
            // 旧版预览必须串行隔离，防止拿到上个文件的预览。
            const old = file => {
                const task = serial.then(async () => {
                    if (signal.aborted) return { file, ok: false, reason: '已停止' };
                    const result = await this.downloadSingleFile(file, courseId, signal);
                    if (result.method === 'legacy') result.submitted = true;
                    return result;
                });
                serial = task.then(r => sleep(r.method === 'legacy' ? 500 : 700), () => sleep(700));
                return task;
            };
            const process = async file => {
                if (limited) return { file, ok: false, reason: '请求过于频繁，请稍后重试' };
                if (fallback || !file.referenceId || !file.activityId || !/\.(pdf|docx?|pptx?|xlsx?)$/i.test(file.name)) return old(file);
                let auth;
                try {
                    auth = await this.authorizePdf(file, signal);
                } catch (error) {
                    if (signal.aborted) return { file, ok: false, reason: '已停止' };
                    console.warn('[NJU-Hub] LMS 授权异常，使用旧版', error.name);
                }
                if (auth?.limited) limited = true;
                if (auth?.reason) return { file, ok: false, reason: auth.reason };
                attempts++;
                if (!auth?.url) {
                    failures++;
                    if (++consecutive >= 3 || (attempts >= 6 && failures * 2 > attempts)) fallback = true;
                    return old(file);
                }
                consecutive = 0;
                if (signal.aborted) return { file, ok: false, reason: '已停止' };
                return this.submitFile(file, auth.url, 'direct', signal);
            };
            // 在 await 前领取唯一索引，每个槽位完成后才领取下一项。
            const worker = async () => {
                while (!signal.aborted && next < files.length) {
                    const file = files[next++];
                    try { results.push(await process(file)); }
                    catch (error) { results.push({ file, ok: false, reason: error.message }); }
                    progress(results.length);
                }
            };
            await Promise.all(Array.from({ length: Math.min(files.length, Config.download.limit || 10) }, worker));
            return results;
        },

        async startDownloadQueue(files, mask) {
            const checked = Array.from(mask.querySelectorAll('.lms-dl-item input:checked'))
                .map(cb => files[Number(cb.id.split('-')[1])]).filter(Boolean);
            const courseId = location.pathname.match(/\/course\/(\d+)/)?.[1];
            const selected = [...new Map(checked.map(file =>
                [JSON.stringify([file.activityId, file.referenceId, file.uploadId]), file])).values()];
            if (!selected.length || !courseId) return;
            if (this.activeBatch) {
                alert('上一批下载仍在进行，请稍后再试');
                return;
            }
            const controller = new AbortController();
            this.activeBatch = controller;
            try {
                this.showDownloadProgress(mask, selected.length);
                const results = await this.runDownloads(selected, courseId, controller.signal,
                    done => this.updateDownloadProgress(mask, done, selected.length));
                if (!controller.signal.aborted) this.showDownloadComplete(mask, results);
            } finally {
                this.activeBatch = null;
            }
        },

        async fetchResources() {
            const courseId = location.pathname.match(/\/course\/(\d+)/)?.[1];
            if (!courseId) return;
            const b = document.getElementById('ball-dl');
            if (b) b.innerText = '...';
            try {
                const files = await this.fetchCourseFiles(courseId, true);
                if (!files.length) return;
                this.showDownloadModal(files);
            } catch (e) {
                console.warn('[NJU-Hub] 获取 LMS 文件列表失败:', e);
            }
            if (b) b.innerHTML = this.DL_ICON;
        },
        showDownloadModal(files) {
            toggleScrollLock(true);
            const mask = document.createElement('div');
            mask.className = 'lms-mask nju-lms-download';

            const checkboxHtml = (i) => Config.download.showCheckbox ?
                `<input type="checkbox" class="lms-ios-checkbox" id="f-${i}" ${Config.download.defaultSelectAll ? 'checked' : ''}>` :
                `<input type="checkbox" id="f-${i}" ${Config.download.defaultSelectAll ? 'checked' : ''} style="display:none">`;

            mask.innerHTML = `
                <div class="lms-panel">
                    <div class="lms-header"><h3>课件下载 (${files.length})</h3><label class="lms-mode">启用新版下载方式
                        <span class="lms-switch">
                            <input type="checkbox" role="switch" id="lms-new-mode" ${Config.download.mode === 'old' ? '' : 'checked'}>
                            <span class="lms-track"><svg class="switch-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 12 4 4 8-8"/></svg></span>
                        </span>
                    </label><button data-nju-ripple class="lms-close nju-material-control" aria-label="关闭" id="lms-dl-close">×</button></div>
                    <div class="lms-list-container lms-scrollable">
                        ${files.map((f, i) => `
                            <div class="lms-dl-item ${Config.download.showCheckbox?'':'no-cb'}" data-idx="${i}">
                                ${checkboxHtml(i)}
                                ${getFileTag(f.name)}
                                <label class="lms-dl-name">${escapeHtml(f.name)}</label>
                            </div>
                        `).join('')}
                    </div>
                    <div class="lms-footer">
                        <div style="display:flex; gap:10px;">
                            <button data-nju-ripple class="nju-material-control lms-btn" id="lms-all">全选</button>
                            <button data-nju-ripple class="nju-material-control lms-btn" id="lms-inv">反选</button>
                        </div>
                        <button data-nju-ripple class="nju-material-control lms-btn lms-btn-prime" data-nju-material-tone="purple" id="lms-do">下载所选</button>
                    </div>
                </div>
            `;
            globalThis.NjuRipple?.attachAll(mask);
            document.body.appendChild(mask);

            const updateRowStyle = () => {
                mask.querySelector('#lms-do').disabled = !mask.querySelector('.lms-dl-item input:checked');
                mask.querySelectorAll('.lms-dl-item').forEach(row => {
                    const cb = row.querySelector('input');
                    if (cb.checked) row.classList.add('selected');
                    else row.classList.remove('selected');
                });
            };
            updateRowStyle();

            mask.querySelectorAll('.lms-dl-item').forEach(row => {
                row.onclick = (e) => {
                    if (e.target.tagName !== 'INPUT') {
                        const cb = row.querySelector('input');
                        cb.checked = !cb.checked;
                    }
                    updateRowStyle();
                };
            });

            const mode = mask.querySelector('#lms-new-mode');
            mode.onchange = async () => {
                Config.download.mode = mode.checked ? 'new' : 'old';
                await chrome.storage.local.set({ lms_dl_mode: Config.download.mode });
            };
            mask.querySelector('#lms-dl-close').onclick = () => gracefulClose(mask);
            mask.querySelector('#lms-all').onclick = () => {
                mask.querySelectorAll('.lms-dl-item input[type=checkbox]').forEach(c => c.checked = true);
                updateRowStyle();
            };
            mask.querySelector('#lms-inv').onclick = () => {
                mask.querySelectorAll('.lms-dl-item input[type=checkbox]').forEach(c => c.checked = !c.checked);
                updateRowStyle();
            };
            mask.querySelector('#lms-do').onclick = async () => {
                await this.startDownloadQueue(files, mask);
            };
            mask.onclick = (e) => { if(e.target === mask) gracefulClose(mask); };
        },

        showDownloadProgress(mask, total) {
            mask.classList.remove('lms-closing');
            mask.innerHTML = `
                <div class="lms-panel lms-progress-panel">
                    <div class="lms-header"><h3>课件下载</h3></div>
                    <div class="lms-progress-body">
                        <div class="lms-progress-icon" aria-hidden="true"></div>
                        <div class="lms-progress-title" role="status" data-progress-count>下载中 0/${total}</div>
                        <button data-nju-ripple class="nju-material-control lms-btn" data-stop>停止后续下载</button>
                    </div>
                </div>
            `;
            globalThis.NjuRipple?.attachAll(mask);
            mask.onclick = () => {};
            mask.querySelector('[data-stop]').onclick = () => {
                this.activeBatch?.abort();
                gracefulClose(mask);
            };
        },

        updateDownloadProgress(mask, completed, total) {
            const count = mask.querySelector('[data-progress-count]');
            if (count) count.textContent = `下载中 ${completed}/${total}`;
        },

        showDownloadComplete(mask, results) {
            const submitted = results.some(result => result.submitted);
            const failed = results.filter(result => !result.ok);
            mask.classList.remove('lms-closing');
            mask.innerHTML = `
                <div class="lms-panel lms-progress-panel">
                    <div class="lms-header"><h3>课件下载</h3><button data-nju-ripple class="nju-material-control lms-close" aria-label="关闭" data-download-close>×</button></div>
                    <div class="lms-progress-body lms-complete-body">
                        <div class="lms-progress-icon done" aria-hidden="true"></div>
                        <div class="lms-progress-title">${failed.length ? failed.length + ' 个文件下载失败' : submitted ? '已提交下载' : '下载完成'}</div>
                        ${failed.length ? `
                            <div class="lms-download-errors">
                                ${failed.map(item => {
                                    const detail = explainDownloadError(item.reason);
                                    return `<div class="lms-download-error">
                                        <div class="lms-download-error-name">${escapeHtml(item.file.name)}</div>
                                        <div>原因：${escapeHtml(detail.cause)}</div>
                                        <div class="lms-download-error-solution">解决方案：${escapeHtml(detail.solution)}</div>
                                        <div class="lms-download-error-technical">技术信息：${escapeHtml(detail.technical)}</div>
                                    </div>`;
                                }).join('')}
                            </div>
                        ` : ''}
                        <div class="lms-footer lms-complete-footer" style="width:100%; box-sizing:border-box; margin-top:28px;">
                            ${failed.length ? '<button data-nju-ripple class="nju-material-control lms-btn" data-retry>重试失败项</button>' : ''}
                            <button data-nju-ripple class="nju-material-control lms-btn lms-btn-prime" data-nju-material-tone="purple" data-download-close>关闭</button>
                        </div>
                    </div>
                </div>
            `;
            globalThis.NjuRipple?.attachAll(mask);
            const retry = mask.querySelector('[data-retry]');
            if (retry) retry.onclick = () => {
                mask.remove();
                this.showDownloadModal(failed.map(item => item.file));
            };
            mask.querySelectorAll('[data-download-close]').forEach(element => {
                element.onclick = () => gracefulClose(mask);
            });
            mask.onclick = (event) => { if (event.target === mask) gracefulClose(mask); };
        },

        initWorker() {
            this.previewUrlResolver = null;
            window.addEventListener('message', (event) => {
                // Preview requests may originate in an LMS iframe. The URL is
                // still restricted to trusted LMS hosts by extractPreviewFileUrl.
                if (event.data?.source !== 'NJU-Hub' || event.data?.type !== 'lms-preview-url') return;
                const extracted = extractPreviewFileUrl(event.data.url);
                const capture = this.previewUrlResolver;
                if (!extracted || !capture || capture.before.has(extracted)) return;
                capture.resolve(extracted);
            });
            chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
                if (request.action !== 'lmsWorkerResolveCurrent') return false;
                this.resolveCurrentActivityFile(request.file || {})
                    .then(sendResponse)
                    .catch(error => sendResponse({ ok: false, error: error?.message || '预览解析失败' }));
                return true;
            });
        },

        async waitFor(selector, timeout = 10000) {
            const start = Date.now();
            while (Date.now() - start < timeout) {
                const element = document.querySelector(selector);
                if (element) return element;
                await sleep(250);
            }
            throw new Error(`等待页面元素超时: ${selector}`);
        },

        async resolveCurrentActivityFile(file) {
            const expectedName = String(file.name || '');
            const start = Date.now();
            let target = null;
            while (Date.now() - start < 12000) {
                const candidates = Array.from(document.querySelectorAll('.file-info .file-name'));
                target = candidates.find(element => (element.textContent || '').trim() === expectedName)
                    || candidates.find(element => (element.getAttribute('original-title') || '').trim() === expectedName);
                if (target) break;
                await sleep(250);
            }
            if (!target) throw new Error(`当前活动页面找不到文件: ${expectedName}`);

            // A hidden/default preview can remain in the DOM. Record all
            // existing file URLs before clicking and accept only a URL created
            // by this selection, otherwise a stale file may be downloaded.
            const before = collectPreviewUrls();
            const bridgeUrl = await new Promise((resolve, reject) => {
                let settled = false;
                const capture = {
                    before,
                    resolve: (url) => {
                        if (settled) return;
                        settled = true;
                        if (this.previewUrlResolver === capture) this.previewUrlResolver = null;
                        resolve(url);
                    }
                };
                this.previewUrlResolver = capture;

                const captureStart = Date.now();
                const run = async () => {
                    try {
                        target.click();
                        await this.waitFor('.document-preview-view-mode', 10000);
                        const noteMode = document.querySelector('#note-mode');
                        if (!noteMode) throw new Error('找不到笔记模式按钮');
                        noteMode.click();

                        while (!settled && Date.now() - captureStart < 12000) {
                            const url = getFreshPreviewUrl(before);
                            if (url) {
                                capture.resolve(url);
                                return;
                            }
                            await sleep(250);
                        }
                        capture.resolve(null);
                    } catch (error) {
                        if (settled) return;
                        settled = true;
                        if (this.previewUrlResolver === capture) this.previewUrlResolver = null;
                        reject(error);
                    }
                };
                run();
            });
            if (bridgeUrl) return { ok: true, url: bridgeUrl };
            throw new Error(`未捕获到当前文件的新 pdf-viewer 签名地址: ${expectedName}`);
        },

        getAttachmentFilename(row) {
            const nameEl = row.querySelector('.file-info .file-name');
            const extEl = row.querySelector('.file-info .file-extension');
            const attr = (nameEl?.getAttribute('original-title') || nameEl?.getAttribute('tipsy-literal') || '').trim();
            if (attr) return attr;
            return `${(nameEl?.textContent || '').trim()}${(extEl?.textContent || '').trim()}`;
        },

        findNativeDownloadLinks(row) {
            return Array.from(row.querySelectorAll('a[href], a[ng-href]')).filter(a => {
                const href = a.getAttribute('href') || a.getAttribute('ng-href') || '';
                return /\/api\/uploads\/.*\/blob/.test(href);
            });
        },

        hookAttachmentRows() {
            document.querySelectorAll('.attachment-body .attachment-row').forEach(row => {
                const nativeLinks = this.findNativeDownloadLinks(row);
                if (nativeLinks.length > 0) {
                    // 5.1 Keep native download channel; ensure click does not bubble to row preview.
                    nativeLinks.forEach(link => {
                        if (link.dataset.njuLmsNativeWired === '1') return;
                        link.dataset.njuLmsNativeWired = '1';
                        link.addEventListener('click', (e) => e.stopPropagation());
                    });
                    const singleItem = row.querySelector('.attachment-operations .single-item');
                    const hasVisibleSingleLink = singleItem && this.findNativeDownloadLinks(singleItem).length > 0;
                    if (singleItem && !hasVisibleSingleLink && !row.querySelector('[data-nju-lms-dl]')) {
                        const btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = 'nju-lms-inline-dl';
                        btn.dataset.njuLmsDl = 'native';
                        btn.textContent = '下载';
                        btn.addEventListener('click', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            nativeLinks[0].click();
                        });
                        singleItem.appendChild(btn);
                    }
                    return;
                }

                // 5.2 No native download link -> inject button using plugin download channel.
                if (row.querySelector('[data-nju-lms-dl]')) return;
                const filename = this.getAttachmentFilename(row);
                if (!filename) return;
                const host = row.querySelector('.attachment-operations .single-item') || row.querySelector('.attachment-operations');
                if (!host) return;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'nju-lms-inline-dl';
                btn.dataset.njuLmsDl = 'custom';
                btn.textContent = '下载';
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.downloadSingleByFilename(filename, btn);
                });
                host.appendChild(btn);
            });
        },

        hookCourseBanners() {
            // 5.3 Add "下载课件" button at bottom-right of P2 .base-info-container.
            document.querySelectorAll('.base-info-container').forEach(container => {
                if (container.querySelector('[data-nju-lms-course-dl]')) return;
                const host = container.querySelector('.course-teacher') || container.querySelector('.base-info');
                if (!host) return;
                if (host.classList.contains('course-teacher')) {
                    host.classList.add('nju-lms-course-teacher-row');
                }
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'nju-lms-inline-dl nju-lms-course-dl';
                btn.dataset.njuLmsCourseDl = '1';
                btn.textContent = '下载课件';
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.fetchResources();
                });
                host.appendChild(btn);
            });
        },

        installDomHooks() {
            const run = () => {
                this.hookAttachmentRows();
                this.hookCourseBanners();
            };
            run();
            let timer = null;
            const observer = new MutationObserver(() => {
                if (timer) return;
                timer = setTimeout(() => {
                    timer = null;
                    run();
                }, 120);
            });
            observer.observe(document.body, { childList: true, subtree: true });
        },

        startMonitor() {
            setInterval(() => {
                const v = document.querySelector('video');
                if (v && Config.video.removeRestrictions) { v.controls = true; v.oncontextmenu = null; }
            }, 2000);
        }
    };

    Logic.init();

    });
})();
