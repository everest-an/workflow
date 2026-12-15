param(
  [string]$Culture = 'zh-CN',
  [int]$TimeoutSeconds = 8
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

try {
  Add-Type -AssemblyName System.Speech
  $recognizers = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
  $picked = $recognizers | Where-Object { $_.Culture.Name -eq $Culture } | Select-Object -First 1
  if (-not $picked) {
    $prefix = $Culture.Split('-')[0]
    $picked = $recognizers | Where-Object { $_.Culture.Name -like "$prefix-*" } | Select-Object -First 1
  }
  if (-not $picked) { $picked = $recognizers | Select-Object -First 1 }
  if (-not $picked) {
    [pscustomobject]@{ text = ''; error = 'no-speech-recognizer'; culture = $Culture } | ConvertTo-Json -Compress
    exit 0
  }

  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($picked)
  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $engine.SetInputToDefaultAudioDevice()
  try {
    $result = $engine.Recognize([TimeSpan]::FromSeconds($TimeoutSeconds))
    if ($null -ne $result -and $result.Text) {
      [pscustomobject]@{
        text = $result.Text
        confidence = [Math]::Round($result.Confidence, 2)
        culture = $picked.Culture.Name
        error = ''
      } | ConvertTo-Json -Compress
    } else {
      [pscustomobject]@{ text = ''; confidence = 0; culture = $picked.Culture.Name; error = 'no-speech' } | ConvertTo-Json -Compress
    }
  } finally {
    $engine.Dispose()
  }
} catch {
  $message = $_.Exception.Message
  if ($message -match 'No audio input|audio input|microphone|not found|0x80004005') {
    $message = 'microphone-unavailable: ' + $message
  }
  [pscustomobject]@{ text = ''; confidence = 0; culture = $Culture; error = $message } | ConvertTo-Json -Compress
}
