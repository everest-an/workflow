param(
  [int]$MaxControls = 140,
  [int]$MaxDepth = 6,
  [int]$BudgetMs = 4500
)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class LiveWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@

function Trim-Text([string]$value, [int]$max) {
  if ([string]::IsNullOrEmpty($value)) { return '' }
  $clean = $value -replace '\s+', ' '
  if ($clean.Length -le $max) { return $clean }
  return $clean.Substring(0, $max)
}

$hwnd = [LiveWin]::GetForegroundWindow()
$titleBuilder = New-Object System.Text.StringBuilder 512
[void][LiveWin]::GetWindowText($hwnd, $titleBuilder, $titleBuilder.Capacity)
$title = Trim-Text $titleBuilder.ToString() 160
$winPid = [uint32]0
[void][LiveWin]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
$processName = ''
try { if ($winPid -ne 0) { $processName = (Get-Process -Id ([int]$winPid) -ErrorAction Stop).ProcessName } } catch { }

$controls = New-Object System.Collections.ArrayList
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$script:sw = [System.Diagnostics.Stopwatch]::StartNew()

function Add-Control($element, [int]$depth) {
  if ($null -eq $element -or $controls.Count -ge $MaxControls -or $depth -gt $MaxDepth -or $script:sw.ElapsedMilliseconds -gt $BudgetMs) { return }
  $role = ''
  $name = ''
  $automationId = ''
  $value = ''
  $enabled = $true
  $bounds = $null
  $isPassword = $false
  try {
    $c = $element.Current
    $role = ($c.ControlType.ProgrammaticName -replace '^ControlType\.', '')
    $isPassword = [bool]$c.IsPassword
    $name = if ($isPassword) { '[password]' } else { Trim-Text $c.Name 120 }
    $automationId = Trim-Text $c.AutomationId 80
    $enabled = [bool]$c.IsEnabled
    $rect = $c.BoundingRectangle
    if (-not $rect.IsEmpty) {
      $bounds = @([int]$rect.X, [int]$rect.Y, [int]$rect.Width, [int]$rect.Height)
    }
    if ($isPassword) {
      $value = '[password]'
    } elseif ($role -eq 'Edit' -or $role -eq 'ComboBox' -or $role -eq 'Document') {
      $vp = $null
      try {
        if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
          $value = Trim-Text ([string]$vp.Current.Value) 160
        }
      } catch { }
    }
  } catch {
    return
  }

  $meaningful = $name -or $value -or $automationId -or ($role -in @('Button', 'Edit', 'ComboBox', 'CheckBox', 'RadioButton', 'ListItem', 'MenuItem', 'TabItem', 'Link', 'Hyperlink', 'Document', 'Window'))
  if ($meaningful -and $role -notin @('Pane', 'Group', 'Custom', 'TitleBar', 'ScrollBar', 'Thumb', 'Separator')) {
    [void]$controls.Add([pscustomobject]@{
      role = $role
      name = $name
      automationId = $automationId
      value = $value
      enabled = $enabled
      bounds = $bounds
    })
  }
}

try {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($null -ne $root) {
    [void]$controls.Add([pscustomobject]@{
      role = 'Window'
      name = $title
      automationId = ''
      value = ''
      enabled = $true
      bounds = $null
    })
    $stack = New-Object System.Collections.Stack
    $stack.Push(@($root, 0))
    while ($stack.Count -gt 0 -and $controls.Count -lt $MaxControls -and $script:sw.ElapsedMilliseconds -lt $BudgetMs) {
      $item = $stack.Pop()
      $el = $item[0]; $depth = [int]$item[1]
      if ($depth -gt 0) { Add-Control $el $depth }
      if ($depth -ge $MaxDepth -or $script:sw.ElapsedMilliseconds -gt $BudgetMs) { continue }
      try {
        $child = $walker.GetFirstChild($el)
        $kids = New-Object System.Collections.ArrayList
        while ($null -ne $child -and $kids.Count -lt 60) {
          [void]$kids.Add($child)
          $child = $walker.GetNextSibling($child)
        }
        for ($i = $kids.Count - 1; $i -ge 0; $i--) { $stack.Push(@($kids[$i], $depth + 1)) }
      } catch { }
    }
  }
} catch { }

$result = [pscustomobject]@{
  process = $processName
  title = $title
  hwnd = $hwnd.ToInt64()
  controls = $controls
  error = ''
}
$result | ConvertTo-Json -Depth 5 -Compress
