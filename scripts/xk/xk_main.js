/**
 * scripts/xk/xk_main.js
 *
 * 主入口：路由分发、初始化、自动确认 MutationObserver、轮询注入
 * 依赖：xk_storage.js → xk_conflict.js → xk_ai.js → xk_ui.js → xk_badges.js → xk_schedule.js
 *
 * 页面路由：
 *   - ehallapp.nju.edu.cn/jwapp/sys/wdkb → 课表页：注入抓取按钮
 *   - xk.nju.edu.cn/xsxkapp → 选课页：浮动岛 + 徽章
 */

(async function () {
    'use strict';

    // 等待 storage 初始化
    const { init, GM_getValue, STORAGE } = window.__XK__;
    await init();

    // 检查总开关
    if (GM_getValue(STORAGE.TOGGLE) === false) return;

    const currentURL = window.location.href;

    // ================== 课表页面 ==================
    if (currentURL.includes('jwapp/sys/wdkb')) {
        const { startSchedulePage } = window.__XK__;
        startSchedulePage();
        return;
    }

    // ================== 选课页面 ==================
    if (!currentURL.includes('xsxkapp')) return;

    const {
        injectStyles, renderIsland, initPopover, injectBadges,
        renderToolbar, applyFilter, applyRowOrder, startNotify
    } = window.__XK__;

    // 初始化全局 pendingAITasks
    window.pendingAITasks = window.pendingAITasks || [];

    /**
     * 自动确认 MutationObserver：监听弹窗中的确认按钮
     */
    const startAutoConfirm = () => {
        const queuedButtons = new WeakSet();
        const obs = new MutationObserver(() => {
            if (!GM_getValue(STORAGE.AUTO, false)) return;
            const btn = document.querySelector('.cv-sure, .cvBtnFlag[data-type="sure"]');
            if (btn && btn.offsetParent && !queuedButtons.has(btn)) {
                queuedButtons.add(btn);
                setTimeout(() => {
                    if (GM_getValue(STORAGE.AUTO, false) && btn.isConnected && btn.offsetParent) {
                        btn.click();
                    }
                }, 50);
            }
        });
        obs.observe(document.body, { childList: true, subtree: true });
    };

    /**
     * 轮询注入：确保页面加载后 UI 和徽章都存在
     */
    const startPolling = () => {
        setInterval(() => {
            if (!document.getElementById('xk-island-root')) {
                injectStyles();
                renderIsland();
                initPopover();
            }
            injectBadges();
            renderToolbar();
            applyFilter();
            applyRowOrder();
        }, 1000);
    };

    // 启动
    injectStyles();
    window.__XK__.startPreselect();
    startAutoConfirm();
    startNotify();

    // 立即启动轮询注入，不阻塞在远端 GitHub 刷新上
    startPolling();

    // 异步刷新 AI 缓存和评价库（就绪后触发一次重标注）
    const { loadAICache, loadDB } = window.__XK__;
    Promise.all([loadAICache(), loadDB()]).then(([cache, db]) => {
        console.log('[NJU-Hub] AI 缓存就绪: ' + Object.keys(cache).length + '条');
        console.log('[NJU-Hub] 评价库就绪: ' + Object.keys(db).length + '门课程');
        document.querySelectorAll('tr.course-tr').forEach(row => {
            delete row.dataset.checkedHub;
        });
        injectBadges();
        applyFilter();
        applyRowOrder();
    });

    // Tab 切换时清除匹配缓存，以便重新匹配
    const tabLinks = document.querySelectorAll('#cvPageHeadTab a');
    tabLinks.forEach(a => {
        a.addEventListener('click', () => {
            document.querySelectorAll('tr.course-tr').forEach(row => {
                delete row.dataset.checkedHub;
            });
        });
    });

    console.log('[NJU-Hub] 选课助手已启动');
})();
