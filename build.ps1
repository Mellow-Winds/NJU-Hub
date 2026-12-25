# build.ps1 — 将 options/sections/*.html 和 options/modules/*.js 拼接回 options/options.html
param([switch]$Package)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# 1. 读取模板
$template = Get-Content -Path "options\template.html" -Raw -Encoding UTF8

# 2. 拼接 sections/*.html
$sectionsDir = "options\sections"
$sectionsHtml = ""
Get-ChildItem -Path $sectionsDir -Filter "*.html" | Sort-Object Name | ForEach-Object {
    $content = Get-Content -Path $_.FullName -Raw -Encoding UTF8
    $sectionsHtml += "`n<!-- ===== $($_.BaseName) ===== -->`n"
    $sectionsHtml += $content.Trim() + "`n"
}
$template = $template.Replace('<!-- SECTIONS -->', $sectionsHtml)

# 3. 生成 modules/*.js 的 script 标签
$modulesDir = "options\modules"
$modulesTags = ""
Get-ChildItem -Path $modulesDir -Filter "*.js" | Sort-Object Name | ForEach-Object {
    $modulesTags += "`n  <script src=""modules/$($_.Name)""></script>"
}
$template = $template.Replace('<!-- MODULES -->', $modulesTags)

# 4. 写回 options.html
$outPath = "options\options.html"
$utf8 = [System.Text.UTF8Encoding]::new($false)
if (!(Test-Path $outPath) -or ((Get-Content $outPath -Raw -Encoding UTF8) -replace "`r","") -cne ($template -replace "`r","")) {
    [System.IO.File]::WriteAllText((Join-Path $PSScriptRoot $outPath), $template, $utf8)
}
Write-Host "✅ build.ps1: options.html 已生成 ($(($template.Length)) 字符)" -ForegroundColor Green
if (!$Package) { return }

# [Decision] 根目录可直接加载到 Chromium。Firefox 仅替换后台入口并补充 Gecko 设置。
$firefox = Get-Content manifest.json -Raw -Encoding UTF8 | ConvertFrom-Json
$overrides = Get-Content firefox.overrides.json -Raw -Encoding UTF8 | ConvertFrom-Json
$firefox.background = $overrides.background
$firefox | Add-Member -NotePropertyName browser_specific_settings -NotePropertyValue $overrides.browser_specific_settings -Force

# [Review] 只打包扩展资源，避免将本地开发记录、测试和依赖复制到浏览器目录。
$resources = @('_locales', 'icons', 'libs', 'message', 'options', 'popup', 'red-black',
    'schedule', 'scripts', 'webportal', 'background.js')
foreach ($browser in 'chromium', 'firefox') {
    $target = Join-Path $PSScriptRoot "dist/$browser"
    if (Test-Path -LiteralPath $target) {
        Remove-Item -LiteralPath $target -Recurse -Force
    }
    New-Item -ItemType Directory -Path "$target/data" -Force | Out-Null
    Copy-Item -LiteralPath $resources -Destination $target -Recurse -Force
    Copy-Item -LiteralPath data/ai_cache.json,data/merged_ratings.json,data/portal_data.json -Destination "$target/data" -Force
    if ($browser -eq 'firefox') {
        # [Review] 保留嵌套的 content_scripts 和资源列表，避免默认序列化深度截断清单。
        [System.IO.File]::WriteAllText("$target/manifest.json", ($firefox | ConvertTo-Json -Depth 32), $utf8)
    } else {
        Copy-Item -LiteralPath manifest.json -Destination $target -Force
    }
    Write-Host "Built $target"
}
