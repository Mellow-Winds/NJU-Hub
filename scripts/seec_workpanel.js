/**
 * scripts/seec_workpanel.js
 *
 * 目标页面: p-nju.seec.seecoder.cn/* (软件工程 SEEC 教学门户)
 * 功能概述: SEEC 作业面板 UI 增强 — 卡片化布局、DDL 倒计时、任务忽略管理
 * 触发方式: 页面加载时自动注入
 * 依赖模块: scripts/seec_xhr_bridge.js (Main World XHR 数据拦截)
 *
 * 详细说明:
 * 1. 通过 seec_xhr_bridge.js 在 Main World 拦截 XHR，获取作业成绩数据
 * 2. 将原版列表式作业面板重构为 3 列卡片网格，按"待完成 / 已完成 / 已截止"分组
 * 3. 每张卡片显示：作业标题、DDL 倒计时（天/时）、成绩状态、紧急程度标记
 * 4. 支持"忽略"指定任务，通过设置面板管理已忽略列表（存入 localStorage）
 * 5. 注入自定义 CSS 美化导航栏、Tab 切换、课件下载按钮等全局 UI
 * 6. 右下角注入设置浮动按钮（FAB），点击弹出忽略任务管理面板
 */

(function () {
    'use strict';

    const TOGGLE_KEY = 'toggle-seec-workpanel';
    const IGNORE_KEY = 'gemini_ignored_tasks';

    // 从 chrome.storage.local 读取开关，从 chrome.storage.sync 读取主题色（与 options.js 一致）
    Promise.all([
        chrome.storage.local.get([TOGGLE_KEY]),
        chrome.storage.sync.get(['ui_theme_color'])
    ]).then(([result, syncResult]) => {
        // 显示增强开关默认开启；课件下载按钮始终初始化，不受此开关影响。
        const displayEnabled = result[TOGGLE_KEY] !== false;
        const theme = syncResult?.ui_theme_color;
        if (displayEnabled && typeof theme === 'string' && /^#[\da-f]{6}$/i.test(theme)) {
            document.documentElement.style.setProperty('--lms-main', theme);
            document.documentElement.style.setProperty('--lms-rgb', [1, 3, 5].map(index => parseInt(theme.slice(index, index + 2), 16)).join(', '));
        }

        startEnhancement(displayEnabled);
    });

    function startEnhancement(displayEnabled = true) {
    let taskMap = {};
    let ignoredTasks = [];
    try {
        const parsed = JSON.parse(localStorage.getItem(IGNORE_KEY) || '[]');
        ignoredTasks = Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        ignoredTasks = [];
    }

    // ==========================================
    // 1. 世界穿锁：注入主世界 XHR 窃听器
    // ==========================================
    // ==========================================
    // 1. 世界穿锁：通过实体文件注入主世界 XHR 窃听器
    // ==========================================
    const injectXHRSpy = () => {
        const script = document.createElement('script');
        // 【核心修改】通过 chrome API 获取扩展内物理文件的 URL，绕过 CSP 纯文本限制
        script.src = chrome.runtime.getURL('scripts/seec_xhr_bridge.js');
        
        script.onload = function() {
            this.remove(); // 注入成功后立刻销毁 DOM 节点，做到无痕
        };
        
        (document.head || document.documentElement).appendChild(script);
    };

    if (displayEnabled) {
        // 监听来自“主世界”的数据
        window.addEventListener('seec_data_leak', (e) => {
            try {
                const res = JSON.parse(e.detail);
                if (res.code === 0 && res.data) {
                    res.data.forEach(t => {
                        if (t.result && t.result.score !== undefined) taskMap[t.name] = t.result.score;
                        else if (t.joined) taskMap[t.name] = '待批改';
                        else if (!taskMap[t.name]) taskMap[t.name] = undefined;
                    });
                    processAssignments(true); // 收到数据立刻强制重绘
                }
            } catch (err) {}
        });

        injectXHRSpy();
    }

    // ==========================================
    // 2. 注入核心视觉规范 CSS
    // ==========================================
    if (displayEnabled) {
        const styleSheet = document.createElement('style');
        styleSheet.type = 'text/css';
        styleSheet.innerText = `
        .global-footer-wrapper, #global-footer-body { display: none !important; }
        .el-timeline { display: none !important; }
        .courseware-tab > .el-table, .courseware-tab > .el-overlay { display: none !important; }

        #menu.el-menu--horizontal { border-bottom: none !important; background: rgba(235, 235, 240, 0.6) !important; backdrop-filter: blur(10px) !important; -webkit-backdrop-filter: blur(10px) !important; border-radius: 16px !important; padding: 6px !important; display: inline-flex !important; align-items: center !important; height: auto !important; margin-top: 12px !important; }
        #menu .el-menu-item { border-bottom: none !important; border-radius: 12px !important; margin: 0 4px !important; height: 38px !important; line-height: 38px !important; font-weight: 700 !important; color: #7f8c8d !important; transition: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1) !important; padding: 0 24px !important; background: transparent !important; }
        #menu .el-menu-item:hover { color: #34495e !important; background: rgba(255,255,255,0.4) !important; }
        #menu .el-menu-item.is-active, #menu .el-menu-item:focus { background: #ffffff !important; color: #2c3e50 !important; font-weight: 900 !important; box-shadow: 0 4px 12px rgba(0,0,0,0.06), 0 1px 3px rgba(0,0,0,0.04) !important; transform: scale(1.02) !important; }

        .el-tab-pane { animation: iosFadeInUp 0.45s cubic-bezier(0.165, 0.84, 0.44, 1) forwards; will-change: transform, opacity; }
        @keyframes iosFadeInUp { 0% { opacity: 0; transform: translateY(15px) scale(0.99); } 100% { opacity: 1; transform: translateY(0) scale(1); } }

        .el-tabs--card > .el-tabs__header { border-bottom: none !important; margin-bottom: 25px !important; padding-left: 5px !important; }
        .el-tabs--card > .el-tabs__header .el-tabs__nav { border: none !important; background: rgba(235, 235, 240, 0.6) !important; backdrop-filter: blur(10px) !important; -webkit-backdrop-filter: blur(10px) !important; border-radius: 16px !important; padding: 6px !important; display: inline-flex !important; box-shadow: inset 0 2px 5px rgba(0,0,0,0.03) !important; }
        .el-tabs--card > .el-tabs__header .el-tabs__item { border: none !important; border-radius: 12px !important; margin: 0 4px !important; height: 38px !important; line-height: 38px !important; font-weight: 700 !important; color: #7f8c8d !important; transition: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1) !important; padding: 0 24px !important; }
        .el-tabs--card > .el-tabs__header .el-tabs__item.is-active { background: #ffffff !important; color: #2c3e50 !important; font-weight: 900 !important; box-shadow: 0 4px 12px rgba(0,0,0,0.06), 0 1px 3px rgba(0,0,0,0.04) !important; transform: scale(1.02) !important; }
        .el-tabs--card > .el-tabs__header .el-tabs__item:not(.is-active):hover { color: #34495e !important; background: rgba(255,255,255,0.4) !important; }

        .el-card__body > .el-button--success { top: 25px !important; right: 25px !important; border-radius: 12px !important; font-weight: 800 !important; box-shadow: 0 4px 12px rgba(103, 194, 58, 0.3) !important; transition: all 0.3s !important; border: none !important; }
        .el-card__body > .el-button--success:hover { transform: translateY(-2px) scale(1.05) !important; box-shadow: 0 6px 16px rgba(103, 194, 58, 0.4) !important; }

        .gemini-main-container { padding: 10px 0; font-family: -apple-system, sans-serif; }
        .gemini-section-title { font-size: 20px !important; font-weight: 900 !important; color: #333 !important; margin: 20px 0 12px 10px !important; display: flex; align-items: center; gap: 8px; }
        .gemini-section-title::before { content: ''; width: 5px; height: 20px; border-radius: 3px; display: inline-block; }
        .title-todo::before { background: #ff4d4f; } .title-done::before { background: #28BD6E; } .title-closed::before { background: #95a5a6; } .title-ignored::before { background: #dcdde1; } .title-cw::before { background: #007bff; }

        .gemini-grid { display: grid !important; grid-template-columns: repeat(3, 1fr) !important; gap: 18px !important; padding: 5px 10px 20px 10px !important; min-height: 20px; }

        .gemini-card { background: rgba(255, 255, 255, 0.98) !important; backdrop-filter: blur(15px); border-radius: 18px !important; padding: 20px !important; height: 100% !important; box-sizing: border-box !important; border: 1px solid rgba(0,0,0,0.06) !important; box-shadow: 0 4px 12px rgba(0,0,0,0.02) !important; transition: all 0.3s cubic-bezier(0.165, 0.84, 0.44, 1) !important; display: flex; flex-direction: column; justify-content: space-between; gap: 10px; position: relative; cursor: pointer; }
        .gemini-card:hover { transform: translateY(-5px); box-shadow: 0 10px 25px rgba(0,0,0,0.08) !important; z-index: 10; }

        .gemini-card-header { display: flex !important; justify-content: space-between !important; align-items: flex-start !important; gap:8px; }
        .gemini-card-title { font-size: 16px !important; font-weight: 800 !important; color: #2c3e50 !important; margin: 0 !important; line-height: 1.4; flex: 1; }
        .gemini-card-countdown { font-size: 14px !important; font-weight: 900 !important; color: #000 !important; white-space: nowrap !important; }
        .gemini-card-info { font-size: 11px !important; color: #7f8c8d !important; margin: 2px 0; }
        .gemini-status-badge { align-self: flex-start; padding: 4px 12px !important; border-radius: 10px !important; font-weight: 900 !important; font-size: 12px !important; }
        .gemini-card-success { border-top: 6px solid #28BD6E !important; } .gemini-card-warning { border-top: 6px solid #f39c12 !important; } .gemini-card-error { border-top: 6px solid #ff4d4f !important; }
        .gemini-card-closed { filter: grayscale(1) !important; opacity: 0.55 !important; background: #f1f2f3 !important; border-top: 6px solid #95a5a6 !important; }
        .badge-success { background: #f0f9eb; color: #67c23a; } .badge-warning { background: #fdf6ec; color: #e6a23c; } .badge-error { background: #fff1f0; color: #ff4d4f; }
        @keyframes gemini-pulse { 0% { box-shadow: 0 0 0 0px rgba(255, 77, 79, 0.2); } 70% { box-shadow: 0 0 0 10px rgba(255, 77, 79, 0); } 100% { box-shadow: 0 0 0 0px rgba(255, 77, 79, 0); } }
        .gemini-urgent-card { animation: gemini-pulse 2s infinite !important; }

        .cw-title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 15px !important; font-weight: 800 !important; color: #2c3e50 !important; line-height: 1.4; height: 42px; margin-bottom: 8px; }
        .gemini-cw-btn { background: #007bff !important; color: #ffffff !important; border-radius: 12px !important; padding: 10px 0 !important; font-size: 14px !important; font-weight: 800 !important; text-align: center !important; text-decoration: none !important; transition: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1) !important; display: block !important; width: 100% !important; box-shadow: 0 4px 10px rgba(0, 123, 255, 0.3) !important; margin-top: 12px; }
        .gemini-card:hover .gemini-cw-btn { background: #0069d9 !important; transform: scale(1.02) !important; box-shadow: 0 6px 15px rgba(0, 123, 255, 0.4) !important; }

        .gemini-fab-setting { position: fixed; right: 30px; bottom: 30px; width: 50px; height: 50px; background: rgba(255,255,255,0.9); backdrop-filter: blur(10px); border-radius: 50%; box-shadow: 0 8px 20px rgba(0,0,0,0.1); display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: bold; color: #333; cursor: pointer; z-index: 100000; transition: all 0.3s; border: 1px solid rgba(0,0,0,0.05); }
        .gemini-fab-setting:hover { transform: scale(1.05); box-shadow: 0 12px 25px rgba(0,0,0,0.15); }
        .gemini-mask { position: fixed; top:0; left:0; width:100%; height:100%; background: rgba(0,0,0,0.3); z-index: 200000; display: flex; align-items: center; justify-content: center; backdrop-filter: blur(8px); animation: fadeIn 0.3s forwards; }
        .gemini-panel { background: rgba(255,255,255,0.95); backdrop-filter: blur(20px); border-radius: 20px; width: 420px; max-height: 75vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.6); animation: popIn 0.4s cubic-bezier(0.165, 0.84, 0.44, 1) forwards; }
        .gemini-panel-header { padding: 20px 24px; font-size: 18px; font-weight: 800; color:#333; border-bottom: 1px solid rgba(0,0,0,0.05); display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.5); }
        .gemini-panel-body { overflow-y: auto; padding: 10px 24px 20px; flex: 1; }
        .gemini-task-opt { display: flex; justify-content: space-between; align-items: center; padding: 14px 0; border-bottom: 1px solid rgba(0,0,0,0.04); }
        .gemini-ios-switch { appearance: none; -webkit-appearance: none; width: 46px; height: 26px; background: #e9e9ea; border-radius: 13px; position: relative; cursor: pointer; outline: none; transition: 0.3s; box-shadow: inset 0 1px 3px rgba(0,0,0,0.1); }
        .gemini-ios-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 22px; height: 22px; border-radius: 50%; background: white; box-shadow: 0 2px 5px rgba(0,0,0,0.2); transition: transform 0.3s; }
        .gemini-ios-switch:checked { background: #28BD6E; } .gemini-ios-switch:checked::after { transform: translateX(20px); }
        .seec-card-actions { display: flex; gap: 10px; margin-top: 12px; }
        .seec-card-actions .lms-btn { flex: 1; text-decoration: none; }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } } @keyframes popIn { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
        `;
        document.head.appendChild(styleSheet);
    }

    function getDDLInfo(timeStr) {
        try {
            const parts = timeStr.split('—');
            const endTimeStr = parts[parts.length - 1].trim();
            const diff = new Date(endTimeStr).getTime() - Date.now();
            if (!Number.isFinite(diff)) return null;
            if (diff <= 0) return { text: "已逾期", level: 'expired' };
            const days = Math.floor(diff / 86400000), hours = Math.floor((diff % 86400000) / 3600000);
            if (days > 0) return { text: `剩余 ${days}天 ${hours}时`, level: days < 3 ? 'warning' : 'normal' };
            return { text: `仅剩 ${hours}时`, level: 'urgent' };
        } catch (e) { return null; }
    }

    // 3. 任务面板渲染
    function processAssignments(forceRefresh = false) {
        const taskTab = document.querySelector('.task-tab > div');
        if (!taskTab) return;
        if (!document.getElementById('gemini-task-main')) {
            const main = document.createElement('div'); main.id = 'gemini-task-main'; main.className = 'gemini-main-container';
            main.innerHTML = `
                <div id="section-todo"><div class="gemini-section-title title-todo">待完成</div><div class="gemini-grid" id="grid-todo"></div></div>
                <div id="section-done"><div class="gemini-section-title title-done">已完成</div><div class="gemini-grid" id="grid-done"></div></div>
                <div id="section-closed"><div class="gemini-section-title title-closed">已结束</div><div class="gemini-grid" id="grid-closed"></div></div>
                <div id="section-ignored" style="display:none;"><div class="gemini-section-title title-ignored">已忽略</div><div class="gemini-grid" id="grid-ignored"></div></div>
            `;
            taskTab.appendChild(main);
        }

        const items = document.querySelectorAll('.el-timeline-item');
        const grids = { todo: document.getElementById('grid-todo'), done: document.getElementById('grid-done'), closed: document.getElementById('grid-closed'), ignored: document.getElementById('grid-ignored') };
        if (!grids.todo) return;

        if (forceRefresh) { Object.values(grids).forEach(g => g.innerHTML = ''); items.forEach(item => item.dataset.processed = 'false'); }

        items.forEach(item => {
            if (item.dataset.processed === 'true') return;
            const node = item.querySelector('.el-timeline-item__content'), titleNode = node?.querySelector('.task-title'), timestampNode = item.querySelector('.el-timeline-item__timestamp'), originalTag = node?.querySelector('.el-tag');
            if (!titleNode || !timestampNode) return;

            const name = titleNode.innerText.trim(); if (!(name in taskMap)) taskMap[name] = undefined;
            const ddlRaw = timestampNode.innerText.trim(), score = taskMap[name], ddl = getDDLInfo(ddlRaw), isOriginallyClosed = originalTag && originalTag.innerText.includes('已关闭'), isIgnored = ignoredTasks.includes(name);

            let cardClass = "gemini-card", badgeClass = "gemini-status-badge", statusText = "", targetGrid = "todo", countdownColor = "#000";

            if (isIgnored) { targetGrid = "ignored"; cardClass += " gemini-card-closed"; badgeClass += " badge-error"; statusText = "已忽略"; countdownColor = "#7f8c8d"; }
            else if (isOriginallyClosed || (ddl && ddl.level === 'expired')) { targetGrid = "closed"; cardClass += " gemini-card-closed"; badgeClass += " badge-error"; statusText = score !== undefined ? `${score}分` : "已关闭"; countdownColor = "#7f8c8d"; }
            else if (score === 100) { targetGrid = "done"; cardClass += " gemini-card-success"; badgeClass += " badge-success"; statusText = "100分"; }
            else {
                targetGrid = "todo"; cardClass += " gemini-card-error"; badgeClass += " badge-error"; statusText = score !== undefined ? `${score}分` : "未参加";
                if (score === '待批改') { statusText = "待批改"; cardClass = cardClass.replace('error', 'warning'); badgeClass = "gemini-status-badge badge-warning"; }
                if (ddl && ddl.level === 'urgent') { cardClass += " gemini-urgent-card"; countdownColor = "#ff4d4f"; }
            }

            const card = document.createElement('div'); card.className = cardClass;
            card.innerHTML = `<div><div class="gemini-card-header"><h3 class="gemini-card-title">${name}</h3><span class="gemini-card-countdown" style="color: ${countdownColor} !important;">${ddl ? ddl.text : ''}</span></div><div class="gemini-card-info" style="margin-top:8px">截止: ${ddlRaw}</div></div><div class="${badgeClass}">${statusText}</div>`;
            card.onclick = (e) => { e.preventDefault(); e.stopPropagation(); titleNode.click(); };
            grids[targetGrid].appendChild(card); item.dataset.processed = 'true';
        });
        document.getElementById('section-ignored').style.display = 'none';
    }

    // 4. 课件面板重构
    function saveCourseware(url, filename) {
        return new Promise((resolve, reject) => {
            chrome.runtime.sendMessage({ action: 'seecDownload', url, filename }, result => {
                const error = chrome.runtime.lastError?.message || (!result?.ok && (result?.error || '下载请求失败'));
                if (error) reject(new Error(error));
                else resolve(result.downloadId);
            });
        });
    }

    let coursewareFiles = [];
    let downloadMask = null;
    function showCoursewareDownload(files = coursewareFiles) {
        if (downloadMask) return;
        // 固定打开面板时的文件快照，翻页或切课不会改变正在提交的队列。
        files = files.slice();
        const mask = document.createElement('div');
        mask.className = 'lms-mask seec-download-mask';
        mask.setAttribute('role', 'dialog');
        mask.setAttribute('aria-modal', 'true');
        mask.setAttribute('aria-label', '课件下载');
        const previousOverflow = document.body.style.overflow;
        const previousFocus = document.activeElement;
        document.body.style.overflow = 'hidden';
        downloadMask = mask;
        let running = false;
        const close = () => {
            if (running || mask.classList.contains('lms-closing')) return;
            mask.classList.add('lms-closing');
            mask.querySelector('.lms-panel')?.classList.add('lms-closing');
            document.body.style.overflow = previousOverflow;
            document.removeEventListener('keydown', onKey);
            setTimeout(() => { mask.remove(); downloadMask = null; previousFocus?.focus(); }, 280);
        };
        const onKey = event => {
            if (event.key === 'Escape') close();
            if (event.key !== 'Tab') return;
            const controls = Array.from(mask.querySelectorAll('button:not(:disabled), input'));
            if (!controls.length) { event.preventDefault(); return; }
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', onKey);
        mask.onclick = event => { if (event.target === mask) close(); };
        document.body.appendChild(mask);

        const renderList = () => {
            mask.innerHTML = `<div class="lms-panel">
                <div class="lms-header"><h3>课件下载 (${files.length})</h3><button type="button" class="lms-close seec-dl-close" aria-label="关闭">×</button></div>
                <div class="lms-list-container lms-scrollable"></div>
                <div class="lms-footer">
                    <div style="display:flex;gap:10px"><button type="button" class="lms-btn seec-dl-all">全选</button><button type="button" class="lms-btn seec-dl-invert">反选</button></div>
                    <button type="button" class="lms-btn lms-btn-prime seec-dl-submit" disabled>下载所选</button>
                </div></div>`;
            const list = mask.querySelector('.lms-list-container');
            const submit = mask.querySelector('.seec-dl-submit');
            const update = () => {
                mask.querySelectorAll('.lms-dl-item').forEach(row => {
                    row.classList.toggle('selected', row.querySelector('.seec-file-select').checked);
                });
                submit.disabled = !mask.querySelectorAll('.seec-file-select:checked').length;
            };
            files.forEach(file => {
                const row = document.createElement('div');
                row.className = 'lms-dl-item';
                row.innerHTML = `<input type="checkbox" class="lms-ios-checkbox seec-file-select"><span class="lms-file-tag"></span><span class="lms-dl-name"></span>`;
                const input = row.querySelector('.seec-file-select');
                input.file = file;
                input.checked = files.length === 1;
                input.setAttribute('aria-label', file.name);
                const ext = file.name.split('.').pop().toLowerCase();
                const tag = row.querySelector('.lms-file-tag');
                tag.textContent = ext.length <= 5 ? ext : 'FILE';
                tag.classList.add(`tag-${/^(pdf|doc|ppt|xls)/.exec(ext)?.[1] || 'file'}`);
                row.querySelector('.lms-dl-name').textContent = file.name;
                row.title = file.name;
                row.onclick = event => { if (event.target !== input) input.checked = !input.checked; update(); };
                input.onchange = update;
                list.appendChild(row);
            });
            if (!files.length) {
                list.textContent = '当前列表暂无课件，请先打开课程的课件页面。';
                list.style.padding = '24px';
            }
            mask.querySelector('.seec-dl-close').onclick = close;
            mask.querySelector('.seec-dl-all').onclick = () => {
                mask.querySelectorAll('.seec-file-select').forEach(input => { input.checked = true; }); update();
            };
            mask.querySelector('.seec-dl-invert').onclick = () => {
                mask.querySelectorAll('.seec-file-select').forEach(input => { input.checked = !input.checked; }); update();
            };
            submit.onclick = () => run(Array.from(mask.querySelectorAll('.seec-file-select:checked'), input => input.file));
            update();
            mask.querySelector('.seec-dl-close').focus();
        };
        const run = async selected => {
            if (running || !selected.length) return;
            running = true;
            mask.innerHTML = `<div class="lms-panel lms-progress-panel">
                <div class="lms-header"><h3>课件下载</h3></div>
                <div class="lms-progress-body" role="status">
                    <div class="lms-progress-icon" aria-hidden="true"></div>
                    <div class="lms-progress-title">正在提交下载，请稍候。</div>
                    <div class="lms-progress-subtitle">文件将保存到浏览器的下载目录。</div>
                    <div class="lms-progress-count"></div><div class="lms-progress-current"></div>
                </div></div>`;
            const results = [];
            for (const file of selected) {
                mask.querySelector('.lms-progress-count').textContent = `已处理 ${results.length} / ${selected.length}`;
                mask.querySelector('.lms-progress-current').textContent = `当前文件：${file.name}`;
                try {
                    if (!file.url) throw new Error('无法识别当前课程，请重新打开课程页面');
                    await saveCourseware(file.url, file.name);
                    results.push({ file, ok: true });
                } catch (error) { results.push({ file, ok: false, error: error.message }); }
            }
            running = false;
            const failed = results.filter(result => !result.ok);
            mask.innerHTML = `<div class="lms-panel lms-progress-panel">
                <div class="lms-header"><h3>课件下载</h3><button type="button" class="lms-close seec-dl-close" aria-label="关闭">×</button></div>
                <div class="lms-progress-body lms-complete-body" role="status">
                    <div class="lms-progress-icon done" aria-hidden="true"></div>
                    <div class="lms-progress-title">${failed.length ? '部分下载未能提交' : '下载已提交'}</div>
                    <div class="lms-progress-subtitle">已提交 ${results.length - failed.length} 个文件${failed.length ? `，${failed.length} 个文件失败` : ''}。<br>保存完成情况请查看浏览器下载列表。</div>
                    <div class="lms-download-errors"></div>
                    <div class="lms-footer lms-complete-footer" style="width:100%;box-sizing:border-box;margin-top:28px">
                        <button type="button" class="lms-btn seec-dl-retry">重试失败文件</button>
                        <button type="button" class="lms-btn lms-btn-prime seec-dl-close">关闭</button>
                    </div>
                </div></div>`;
            if (failed.length) {
                mask.querySelector('.lms-progress-icon').style.display = 'none';
                failed.forEach(result => {
                    const detail = document.createElement('div');
                    detail.className = 'lms-download-error';
                    detail.textContent = `${result.file.name}：${result.error}。可重试，或点击阅读后手动保存。`;
                    mask.querySelector('.lms-download-errors').appendChild(detail);
                });
            }
            const retry = mask.querySelector('.seec-dl-retry');
            retry.style.display = failed.length ? '' : 'none';
            retry.onclick = () => run(failed.map(result => result.file));
            mask.querySelectorAll('.seec-dl-close').forEach(button => { button.onclick = close; });
            mask.querySelector('.seec-dl-close').focus();
        };
        renderList();
    }

    function processCourseware() {
        // 测试环境没有外层参数时默认渲染完整面板；生产环境由显示增强开关决定是否生成卡片。
        const visualEnhancementEnabled = typeof displayEnabled === 'boolean' ? displayEnabled : true;
        const cwTab = document.querySelector('.courseware-tab');
        const existingBall = document.getElementById('seec-dl-ball');
        if (existingBall) existingBall.style.display = cwTab && cwTab.getClientRects().length ? 'flex' : 'none';
        if (!cwTab) return;

        const rows = cwTab.querySelectorAll('.el-table__row');
        if (!existingBall) {
            const ball = document.createElement('button');
            ball.id = 'seec-dl-ball';
            ball.type = 'button';
            ball.className = 'lms-circle-ball lms-ball-green';
            ball.title = '课件下载（当前列表）';
            ball.setAttribute('aria-label', '课件下载');
            ball.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" style="display:block"><path fill="currentColor" d="M5 20h14v-2H5v2zM19 9h-4V3H9v6H5l7 7 7-7z"/></svg>';
            ball.onclick = () => { processCourseware(); showCoursewareDownload(); };
            document.body.appendChild(ball);
        }

        const courseId = location.pathname.match(/\/course\/(\d+)/)?.[1];
        // Vue 可复用表格行；切课、翻页或更新资料后按当前列表重建，避免保存旧课程文件。
        const signature = JSON.stringify([location.pathname, Array.from(rows, row => row.innerText)]);

        // 下载器独立于显示增强：即使关闭卡片化显示，也始终从原始表格同步文件。
        const downloadBall = document.getElementById('seec-dl-ball');
        if (downloadBall?.dataset.filesSignature !== signature) {
            coursewareFiles = Array.from(rows, row => {
                const nameCell = row.cells?.[1];
                if (!nameCell) return null;
                const fileName = nameCell.innerText.trim();
                const ossUrl = courseId ? `https://seec-portal.oss-cn-hangzhou.aliyuncs.com/${courseId}/${encodeURIComponent(fileName)}` : null;
                return { name: fileName, url: ossUrl };
            }).filter(Boolean);
            if (downloadBall) downloadBall.dataset.filesSignature = signature;
        }

        if (!visualEnhancementEnabled) return;

        let cwGridContainer = document.getElementById('gemini-cw-main');
        if (!cwGridContainer) {
            cwGridContainer = document.createElement('div');
            cwGridContainer.id = 'gemini-cw-main';
            cwGridContainer.className = 'gemini-main-container';
            cwGridContainer.innerHTML = `<div class="gemini-section-title title-cw">课程资料库</div><div class="gemini-grid" id="grid-courseware"></div>`;
            cwTab.appendChild(cwGridContainer);
        }

        const grid = document.getElementById('grid-courseware');
        if (cwGridContainer.dataset.signature === signature) return;
        cwGridContainer.dataset.signature = signature;
        grid.replaceChildren();

        rows.forEach(row => {

            const nameCell = row.cells[1], sizeCell = row.cells[2], dateCell = row.cells[3];
            if (!nameCell) return;

            const fileName = nameCell.innerText.trim();
            const fileSize = sizeCell ? sizeCell.innerText.trim() : '';
            const fileDate = dateCell ? dateCell.innerText.trim() : '';
            const ossUrl = courseId ? `https://seec-portal.oss-cn-hangzhou.aliyuncs.com/${courseId}/${encodeURIComponent(fileName)}` : null;
            const file = { name: fileName, url: ossUrl };

            const ext = fileName.split('.').pop().toLowerCase();
            let borderColor = '#007bff';
            if (ext === 'pdf') { borderColor = '#ff4d4f'; }
            else if (ext.startsWith('doc')) { borderColor = '#40a9ff'; }
            else if (ext.startsWith('ppt')) { borderColor = '#fa8c16'; }
            else if (ext.startsWith('xls')) { borderColor = '#52c41a'; }

            const card = document.createElement('div');
            card.className = 'gemini-card';
            card.style.borderTop = `6px solid ${borderColor}`;

            card.innerHTML = `
                <div>
                    <h3 class="cw-title"></h3>
                    <div class="gemini-card-info seec-file-size" style="margin-top:4px"></div>
                    <div class="gemini-card-info seec-file-date"></div>
                </div>
                <div>
                    <div class="seec-card-actions">
                        <a class="lms-btn seec-read" target="_blank" rel="noopener noreferrer">阅读</a>
                        <button type="button" class="lms-btn lms-btn-prime seec-save">下载</button>
                    </div>
                    <div class="gemini-card-info seec-save-status" role="status"></div>
                </div>
            `;

            const title = card.querySelector('.cw-title');
            title.textContent = fileName;
            title.title = fileName;
            card.querySelector('.seec-file-size').textContent = `大小: ${fileSize}`;
            card.querySelector('.seec-file-date').textContent = `上传: ${fileDate}`;
            if (ossUrl) card.querySelector('.seec-read').href = ossUrl;
            const saveButton = card.querySelector('.seec-save');
            const saveStatus = card.querySelector('.seec-save-status');
            saveButton.onclick = async () => {
                if (saveButton.disabled) return;
                saveButton.disabled = true;
                saveButton.textContent = '提交中…';
                saveStatus.textContent = '';
                try {
                    if (!file.url) throw new Error('无法识别当前课程，请重新打开课程页面');
                    await saveCourseware(file.url, file.name);
                    saveStatus.textContent = '已提交下载';
                } catch (error) {
                    saveStatus.textContent = `下载失败：${error.message}，请重试`;
                } finally {
                    saveButton.disabled = false;
                    saveButton.textContent = '下载';
                }
            };
            grid.appendChild(card);
        });
    }

    setInterval(() => {
        if (displayEnabled) processAssignments(false);
        processCourseware();
    }, 800);

    // 5. 设置面板模块 (文字图标)
    if (displayEnabled) {
        const settingBtn = document.createElement('div');
        settingBtn.className = 'gemini-fab-setting';
        settingBtn.style.right = '30px';
        settingBtn.style.bottom = '90px';
        settingBtn.title = '选择哪些作业显示在任务列表';
        settingBtn.innerHTML = '设置';
        document.body.appendChild(settingBtn);
        settingBtn.onclick = () => {
            if (document.getElementById('gemini-setting-mask')) return;
            const mask = document.createElement('div');
            mask.id = 'gemini-setting-mask';
            mask.className = 'gemini-mask';
            const tasks = Object.keys(taskMap).length > 0 ? Object.keys(taskMap) : Array.from(document.querySelectorAll('.task-title')).map(n => n.innerText.trim());
            const taskHtml = [...new Set(tasks)].map(t => `<div class="gemini-task-opt"><span style="font-size:14px; font-weight:600; color:#333;">${t}</span><input type="checkbox" class="gemini-ios-switch" data-task="${t}" ${!ignoredTasks.includes(t) ? 'checked' : ''}></div>`).join('');
            mask.innerHTML = `<div class="gemini-panel"><div class="gemini-panel-header"><span>选择哪些作业显示在任务列表</span><span style="cursor:pointer; color:#999;" id="gemini-close-setting">×</span></div><div class="gemini-panel-body"><div style="font-size:12px;color:#888;padding-top:12px">开启表示显示，关闭表示隐藏。</div>${taskHtml || '<div style="text-align:center; color:#999; padding:20px;">请先打开“任务”页加载数据</div>'}</div></div>`;
            document.body.appendChild(mask);
            const closeSetting = () => {
                document.removeEventListener('keydown', onKey);
                mask.style.animation = 'fadeIn 0.3s reverse';
                setTimeout(() => { mask.remove(); processAssignments(true); }, 280);
            };
            const onKey = (ev) => { if (ev.key === 'Escape') closeSetting(); };
            document.addEventListener('keydown', onKey);
            mask.onclick = (ev) => { if (ev.target === mask) closeSetting(); };
            mask.querySelectorAll('.gemini-ios-switch').forEach(sw => sw.onchange = (e) => { const tName = e.target.dataset.task; if (!e.target.checked) { if (!ignoredTasks.includes(tName)) ignoredTasks.push(tName); } else { ignoredTasks = ignoredTasks.filter(t => t !== tName); } localStorage.setItem(IGNORE_KEY, JSON.stringify(ignoredTasks)); });
            mask.querySelector('#gemini-close-setting').onclick = closeSetting;
        };
    }

    // 6. 报错清洗与初始唤醒
    if (displayEnabled) {
        new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
            if (n.nodeType !== 1) return;
            const toast = n.matches?.('.el-message--error') ? n : n.querySelector?.('.el-message--error');
            if (toast && (toast.innerText?.includes('SQL') || toast.innerText?.includes('Duplicate'))) toast.remove();
        }))).observe(document.body, { childList: true, subtree: true });
        let clicked = false; const clickTimer = setInterval(() => { const tab = document.getElementById('tab-task'); if (tab && !clicked) { if(!tab.classList.contains('is-active')) tab.click(); clicked = true; clearInterval(clickTimer); } }, 100); setTimeout(() => clearInterval(clickTimer), 5000);
    }

    } // end startEnhancement

})();
