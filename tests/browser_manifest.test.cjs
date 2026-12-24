const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('MV3 selects one background mechanism per browser and loads message dependencies in order', () => {
    const chromium = require('../manifest.json');
    const firefox = { ...chromium, ...require('../firefox.overrides.json') };
    assert.equal(chromium.manifest_version, 3);
    assert.deepEqual(chromium.background, { service_worker: 'background.js' });
    assert.equal(chromium.browser_specific_settings, undefined);
    assert.equal(firefox.browser_specific_settings.gecko.id, 'nju-hub@mellow-winds.github.io');

    // [Review] Firefox 按清单顺序执行脚本，依赖应与 Chromium worker 的导入顺序一致。
    const worker = fs.readFileSync(path.join(__dirname, '..', chromium.background.service_worker), 'utf8');
    const imports = worker.match(/importScripts\(([^)]*)\)/)[1].split(',').map(s => s.trim().slice(1, -1));
    assert.deepEqual(firefox.background, { scripts: [...imports, 'background.js'] });
    for (const file of firefox.background.scripts) {
        assert.ok(fs.existsSync(path.join(__dirname, '..', file)), file);
    }
});
