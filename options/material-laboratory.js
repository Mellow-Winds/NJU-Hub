(function () {
    'use strict';

    const MODE_KEY = 'ui_material_mode';
    const CONFIG_KEY = 'ui_material_config';
    const defaults = { blur: 24, opacity: 42, reducedTransparency: false, still: false };

    let state = {
        mode: 'liquid-glass',
        ...defaults
    };
    let saveTimer = 0;

    const normalizeConfig = (value) => {
        const source = value && typeof value === 'object' ? value : {};
        return {
            blur: defaults.blur,
            opacity: defaults.opacity,
            reducedTransparency: source.reducedTransparency === true,
            still: source.still === true
        };
    };

    const storageCall = (area, method, ...args) => new Promise((resolve, reject) => {
        try {
            area[method](...args, (result) => {
                const error = chrome.runtime?.lastError;
                if (error) reject(new Error(error.message));
                else resolve(result || {});
            });
        } catch (error) {
            reject(error);
        }
    });

    const renderLaboratory = (host) => {
        host.innerHTML = `
            <div class="lab-page"><div class="lab-card lab-controls" aria-labelledby="material-laboratory-title">
                <div class="lab-controls-heading">
                    <h3 id="material-laboratory-title">显示辅助</h3>
                </div>
                <div class="lab-preferences">
                    <div class="toggle-group">
                        <div class="toggle-info"><span class="label">降低透明度</span></div>
                        <label class="switch"><input id="lab-reduced-transparency" type="checkbox" aria-label="降低透明度"><span class="slider round"></span></label>
                    </div>
                    <div class="toggle-group">
                        <div class="toggle-info"><span class="label">减少动态效果</span></div>
                        <label class="switch"><input id="lab-still" type="checkbox" aria-label="减少动态效果"><span class="slider round"></span></label>
                    </div>
                </div>
            </div></div>`;
    };

    const apply = () => {
        const root = document.documentElement;
        const opacity = state.reducedTransparency ? 88 : defaults.opacity;
        root.dataset.njuMode = 'liquid-glass';
        root.dataset.njuGlobalMode = 'liquid-glass';
        root.dataset.njuGlobalStill = String(state.still);
        root.dataset.njuReducedTransparency = String(state.reducedTransparency);
        root.dataset.njuWallpaperEnabled = 'false';
        root.classList.remove('ui-wallpaper-enabled');
        root.style.removeProperty('--personalize-wallpaper-image');
        root.style.removeProperty('--nju-global-wallpaper-image');
        root.style.setProperty('--personalize-blur', `${defaults.blur}px`);
        root.style.setProperty('--personalize-opacity', `${opacity}%`);
        root.style.setProperty('--nju-global-blur', `${defaults.blur}px`);
        root.style.setProperty('--nju-global-opacity', `${opacity}%`);
        root.dataset.njuStill = String(state.still);

        const reducedTransparency = document.getElementById('lab-reduced-transparency');
        const still = document.getElementById('lab-still');
        if (reducedTransparency) reducedTransparency.checked = state.reducedTransparency;
        if (still) still.checked = state.still;
    };

    const saveConfig = () => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            storageCall(chrome.storage.sync, 'set', {
                [MODE_KEY]: 'liquid-glass',
                ui_theme_mode: 'light',
                [CONFIG_KEY]: {
                    blur: defaults.blur,
                    opacity: defaults.opacity,
                    reducedTransparency: state.reducedTransparency,
                    still: state.still
                }
            }).catch(() => {});
        }, 180);
    };

    const loadState = async () => {
        const sync = await storageCall(chrome.storage.sync, 'get', [CONFIG_KEY]);
        state = {
            ...state,
            ...normalizeConfig(sync[CONFIG_KEY]),
            mode: 'liquid-glass'
        };
        apply();
    };

    const mount = () => {
        const host = document.getElementById('material-laboratory');
        if (!host) return;
        renderLaboratory(host);
        apply();

        host.addEventListener('input', (event) => {
            if (event.target.id === 'lab-reduced-transparency') state.reducedTransparency = event.target.checked;
            if (event.target.id === 'lab-still') state.still = event.target.checked;
            if (['lab-reduced-transparency', 'lab-still'].includes(event.target.id)) {
                apply();
                saveConfig();
            }
        });

        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'sync' && (changes[MODE_KEY] || changes[CONFIG_KEY])) loadState().catch(() => {});
        });
        loadState().catch((error) => console.warn('显示辅助配置读取失败：', error));
    };

    document.addEventListener('DOMContentLoaded', mount, { once: true });
})();
