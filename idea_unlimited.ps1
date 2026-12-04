# idea.ai Unlimited video generator (SURFACE_UNLIMITED / SOURCE_UNLIMITED) - free on trial
# Auth = cookies + cfToken bearer. Both expire in hours; re-grab when calls 401.
param(
  [string]$Bearer = "eyJ...PASTE_CFtoken...",
  [string]$Cookie = "cfauth_uid=31450476; cfauth_sig=...; cfsub_studio_ai_status=trial:active:monthly; cf_clearance=...; __cf_bm=...; fm_session=...",
  [string[]]$Prompts = @(
    "a tiny astronaut cat floating in space, cinematic",
    "a neon city flythrough at night, cinematic"
  ),
  [string]$Model = "VIDEO_GENERATOR_MODEL_BYTEDANCE_SEEDANCE_2_MINI",  # or VIDEO_GENERATOR_MODEL_MINIMAX_HAILUO_V3_FAST
  [string]$Resolution = "PROMPT_TO_VIDEO_GENERATOR_CONTENT_RESOLUTION_480P",  # _480P / _720P / _768P
  [string]$Aspect = "PROMPT_TO_VIDEO_GENERATOR_CONTENT_ASPECT_RATIO_9_16",     # _16_9 / _1_1 / _9_16
  [int]$Seconds = 4,
  [string]$OutDir = "C:\Users\omarh\Videos\NOWAYHOME\out"
)

$h = @{
  Cookie = $Cookie; Authorization = "Bearer $Bearer"
  "connect-protocol-version" = "1"; "content-type" = "application/json"; "accept" = "*/*"
  "User-Agent" = "Mozilla/5.0 Chrome/158.0"
  Origin = "https://www.idea.ai"; Referer = "https://www.idea.ai/unlimited/ai-video-generator"
}
$svc = "https://www.idea.ai/idea.studiomediamatrix.v1.StudioMediaMatrixService"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

foreach ($p in $Prompts) {
  $body = @{
    visibility = "SESSION_VISIBILITY_PUBLIC"
    source     = "SOURCE_UNLIMITED"
    sessionRequestPromptToVideoGeneratorContent = @{
      serviceType  = "SERVICE_TYPE_VIDEO_GENERATOR"
      promptContent = @{ prompt = $p }
      resolution   = $Resolution
      model        = $Model
      aspectRatio  = $Aspect
      videoDuration = @{ inSeconds = $Seconds }
    }
  } | ConvertTo-Json -Depth 8

  $s = Invoke-RestMethod "$svc/InitiateSession" -Method Post -Headers $h -Body $body -TimeoutSec 40
  $sid = $s.session.id
  Write-Host "submitted [$sid] $p"

  $done = $false
  for ($i = 0; $i -lt 40 -and -not $done; $i++) {
    Start-Sleep -Seconds 10
    $m = Invoke-RestMethod "$svc/GetSessionMedia" -Method Post -Headers $h -TimeoutSec 30 `
      -Body "{`"serviceType`":`"SERVICE_TYPE_VIDEO_GENERATOR`",`"sessionId`":`"$sid`",`"pagination`":{`"take`":100}}"
    $it = $m.items[0]
    if ($it.status -eq "MEDIA_STATUS_COMPLETED") {
      $url = $it.videoContent.generatedVideoUrl
      $safe = ($p -replace '[^a-z0-9]+', '-').Trim('-')
      $file = Join-Path $OutDir "$safe-$($sid.Substring(0,6)).mp4"
      & curl.exe -s -A "Mozilla/5.0 Chrome/158.0" -e "https://www.idea.ai/" -o $file $url
      Write-Host "  DONE -> $file ($((Get-Item $file).Length) bytes)"
      $done = $true
    }
    elseif ($it.status -match 'FAILED|ERROR') { Write-Host "  FAILED"; $done = $true }
  }
  if (-not $done) { Write-Host "  timeout [$sid]" }
}