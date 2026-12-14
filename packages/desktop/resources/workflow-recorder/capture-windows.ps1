param(
  [Parameter(Mandatory = $true)][string]$OutFile,
  [Parameter(Mandatory = $true)][string]$ScreenshotDir,
  [Parameter(Mandatory = $true)][string]$StopFile,
  [int]$IdleSeconds = 120,
  [int]$SnapshotSeconds = 5,
  [string]$BlocklistFile = ''
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$source = @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

namespace WorkflowRecorder
{
    public static class Agent
    {
        private const int WH_MOUSE_LL = 14;
        private const int WH_KEYBOARD_LL = 13;
        private const int WM_KEYDOWN = 0x0100;
        private const int WM_SYSKEYDOWN = 0x0104;
        private const int WM_LBUTTONDOWN = 0x0201;
        private const int WM_RBUTTONDOWN = 0x0204;
        private const int WM_MOUSEWHEEL = 0x020A;
        private const uint WM_QUIT = 0x0012;

        private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSLLHOOKSTRUCT
        {
            public POINT Pt;
            public uint MouseData;
            public uint Flags;
            public uint Time;
            public IntPtr ExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KBDLLHOOKSTRUCT
        {
            public uint VkCode;
            public uint ScanCode;
            public uint Flags;
            public uint Time;
            public IntPtr ExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern bool PostThreadMessage(uint idThread, uint msg, IntPtr wParam, IntPtr lParam);

        private static StreamWriter Writer;
        private static readonly object Sync = new object();
        private static string ScreenshotRoot;
        private static string StopPath;
        private static List<string> Blocklist = new List<string>();
        private static IntPtr MouseHook = IntPtr.Zero;
        private static IntPtr KeyboardHook = IntPtr.Zero;
        private static HookProc MouseProc;
        private static HookProc KeyboardProc;
        private static readonly BlockingCollection<Action> Queue = new BlockingCollection<Action>();
        private static long LastInputMs = NowMs();
        private static long LastTextMs = 0;
        private static long LastSnapshotMs = 0;
        private static string LastWindowKey = "";
        private static bool IdleLogged = false;
        private static long IdleStartedMs = 0;
        private static uint MainThreadId = 0;

        public static void Run(string outFile, string screenshotDir, string stopFile, int idleSeconds, int snapshotSeconds, string blocklistFile)
        {
            try { SetProcessDPIAware(); } catch { }
            ScreenshotRoot = screenshotDir;
            StopPath = stopFile;
            Directory.CreateDirectory(screenshotDir);
            LoadBlocklist(blocklistFile);

            Writer = new StreamWriter(new FileStream(outFile, FileMode.Append, FileAccess.Write, FileShare.ReadWrite), new UTF8Encoding(false));
            WriteRaw("{\"ts\":\"" + IsoNow() + "\",\"time\":" + NowMs() + ",\"type\":\"session-start\"}");

            Thread worker = new Thread(WorkerLoop);
            worker.IsBackground = true;
            worker.Start();

            MouseProc = MouseHookCallback;
            KeyboardProc = KeyboardHookCallback;
            IntPtr module = GetModuleHandle(Process.GetCurrentProcess().MainModule.ModuleName);
            MouseHook = SetWindowsHookEx(WH_MOUSE_LL, MouseProc, module, 0);
            KeyboardHook = SetWindowsHookEx(WH_KEYBOARD_LL, KeyboardProc, module, 0);
            if (MouseHook == IntPtr.Zero && KeyboardHook == IntPtr.Zero)
            {
                WriteRaw("{\"ts\":\"" + IsoNow() + "\",\"time\":" + NowMs() + ",\"type\":\"privacy\",\"window\":\"[hook-failed]\"}");
                Cleanup();
                return;
            }

            System.Threading.Timer snapshotTimer = new System.Threading.Timer(delegate { SnapshotTick(snapshotSeconds); }, null, 1000, 1000);
            System.Threading.Timer idleTimer = new System.Threading.Timer(delegate { IdleTick(idleSeconds); }, null, 1000, 1000);
            System.Threading.Timer stopTimer = new System.Threading.Timer(delegate { StopTick(); }, null, 500, 500);
            GC.KeepAlive(snapshotTimer);
            GC.KeepAlive(idleTimer);
            GC.KeepAlive(stopTimer);

            MainThreadId = GetCurrentThreadId();
            Application.Run(new ApplicationContext());

            Cleanup();
            try { Queue.CompleteAdding(); } catch { }
        }

        private static void Cleanup()
        {
            try { if (MouseHook != IntPtr.Zero) UnhookWindowsHookEx(MouseHook); } catch { }
            try { if (KeyboardHook != IntPtr.Zero) UnhookWindowsHookEx(KeyboardHook); } catch { }
            MouseHook = IntPtr.Zero;
            KeyboardHook = IntPtr.Zero;
            try
            {
                WriteRaw("{\"ts\":\"" + IsoNow() + "\",\"time\":" + NowMs() + ",\"type\":\"session-stop\"}");
                Writer.Flush();
                Writer.Dispose();
            }
            catch { }
        }

        private static void WorkerLoop()
        {
            foreach (Action action in Queue.GetConsumingEnumerable())
            {
                try { action(); } catch { }
            }
        }

        private static void Enqueue(Action action)
        {
            try { Queue.Add(action); } catch { }
        }

        private static void LoadBlocklist(string path)
        {
            try
            {
                if (!string.IsNullOrWhiteSpace(path) && File.Exists(path))
                {
                    foreach (string line in File.ReadAllLines(path))
                    {
                        string value = line.Trim();
                        if (value.Length > 0) Blocklist.Add(value.ToLowerInvariant());
                    }
                }
            }
            catch { }
        }

        private static bool IsBlocked(string process, string title)
        {
            string p = (process ?? "").ToLowerInvariant();
            string t = (title ?? "").ToLowerInvariant();
            foreach (string pattern in Blocklist)
            {
                if (p.Length > 0 && p.Contains(pattern)) return true;
                if (t.Length > 0 && t.Contains(pattern)) return true;
            }
            return false;
        }

        private static IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            try
            {
                if (nCode >= 0)
                {
                    int message = wParam.ToInt32();
                    MSLLHOOKSTRUCT data = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                    LastInputMs = NowMs();
                    if (message == WM_LBUTTONDOWN || message == WM_RBUTTONDOWN)
                    {
                        POINT point = data.Pt;
                        IntPtr hwnd = GetForegroundWindow();
                        string button = message == WM_RBUTTONDOWN ? "right" : "left";
                        Enqueue(delegate { CaptureClick(hwnd, point, button); });
                    }
                    else if (message == WM_MOUSEWHEEL)
                    {
                        int delta = (short)((data.MouseData >> 16) & 0xFFFF);
                        POINT point = data.Pt;
                        IntPtr hwnd = GetForegroundWindow();
                        Enqueue(delegate { CaptureScroll(hwnd, point, delta); });
                    }
                }
            }
            catch { }
            return CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
        }

        private static IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            try
            {
                if (nCode >= 0)
                {
                    int message = wParam.ToInt32();
                    if (message == WM_KEYDOWN || message == WM_SYSKEYDOWN)
                    {
                        KBDLLHOOKSTRUCT data = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
                        LastInputMs = NowMs();
                        int vk = (int)data.VkCode;
                        bool ctrl = (GetAsyncKeyState(0x11) & 0x8000) != 0;
                        bool alt = (GetAsyncKeyState(0x12) & 0x8000) != 0;
                        bool shift = (GetAsyncKeyState(0x10) & 0x8000) != 0;
                        bool win = (GetAsyncKeyState(0x5B) & 0x8000) != 0 || (GetAsyncKeyState(0x5C) & 0x8000) != 0;
                        bool modifier = ctrl || alt || win;
                        string key = KeyName(vk);
                        bool special = IsSpecialKey(vk);
                        if (modifier || special)
                        {
                            List<string> mods = new List<string>();
                            if (ctrl) mods.Add("Ctrl");
                            if (alt) mods.Add("Alt");
                            if (shift) mods.Add("Shift");
                            if (win) mods.Add("Win");
                            string modJson = "[" + JoinQuoted(mods) + "]";
                            string keyCopy = key;
                            Enqueue(delegate { CaptureKey(keyCopy, modJson); });
                        }
                        else
                        {
                            long now = NowMs();
                            if (now - LastTextMs > 2000)
                            {
                                LastTextMs = now;
                                Enqueue(delegate { CaptureText(); });
                            }
                        }
                    }
                }
            }
            catch { }
            return CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
        }

        private static bool IsSpecialKey(int vk)
        {
            if (vk == 0x09 || vk == 0x0D || vk == 0x1B || vk == 0x08 || vk == 0x2E) return true;
            if (vk >= 0x21 && vk <= 0x28) return true;
            if (vk >= 0x70 && vk <= 0x87) return true;
            if (vk == 0x2C || vk == 0x2D || vk == 0x24 || vk == 0x23 || vk == 0x22 || vk == 0x21) return true;
            return false;
        }

        private static string KeyName(int vk)
        {
            try
            {
                Keys key = (Keys)vk;
                string name = key.ToString();
                if (name.Length == 2 && name[0] == 'D' && char.IsDigit(name[1])) return name.Substring(1);
                if (name == "Return") return "Enter";
                if (name == "Escape") return "Esc";
                if (name == "Prior") return "PageUp";
                if (name == "Next") return "PageDown";
                if (name == "Capital") return "CapsLock";
                return name;
            }
            catch { return "Key" + vk; }
        }

        private static void CaptureClick(IntPtr hwnd, POINT point, string button)
        {
            WindowInfo info = GetWindowInfo(hwnd);
            bool blocked = IsBlocked(info.Process, info.Title);
            string targetJson = "null";
            bool password = false;
            try
            {
                AutomationElement element = AutomationElement.FromPoint(new System.Windows.Point(point.X, point.Y));
                if (element != null)
                {
                    AutomationElement.AutomationElementInformation current = element.Current;
                    password = current.IsPassword;
                    string name = password ? "[password]" : Trim(current.Name, 160);
                    string id = Trim(current.AutomationId, 120);
                    string role = (current.ControlType == null ? "" : current.ControlType.ProgrammaticName).Replace("ControlType.", "");
                    System.Windows.Rect bounds = current.BoundingRectangle;
                    string boundsJson = "null";
                    if (!bounds.IsEmpty)
                    {
                        boundsJson = "[" + ((int)bounds.X) + "," + ((int)bounds.Y) + "," + ((int)bounds.Width) + "," + ((int)bounds.Height) + "]";
                    }
                    targetJson = "{\"role\":\"" + JsonEscape(role) + "\",\"name\":\"" + JsonEscape(name)
                        + "\",\"automationId\":\"" + JsonEscape(id) + "\",\"bounds\":" + boundsJson
                        + ",\"isPassword\":" + (password ? "true" : "false") + "}";
                }
            }
            catch { }

            string screenshot = null;
            if (!blocked && !password)
            {
                screenshot = CaptureScreenshot(hwnd, info.Process);
            }

            StringBuilder json = new StringBuilder();
            json.Append("{\"ts\":\"").Append(IsoNow()).Append("\",\"time\":").Append(NowMs());
            json.Append(",\"type\":\"click\",\"button\":\"").Append(button).Append("\"");
            json.Append(",\"x\":").Append(point.X).Append(",\"y\":").Append(point.Y);
            AppendWindowFields(json, info, blocked);
            json.Append(",\"target\":").Append(targetJson);
            if (blocked) json.Append(",\"blocked\":true");
            if (!string.IsNullOrEmpty(screenshot)) json.Append(",\"screenshot\":\"").Append(JsonEscape(screenshot)).Append("\"");
            json.Append("}");
            WriteRaw(json.ToString());
        }

        private static void CaptureScroll(IntPtr hwnd, POINT point, int delta)
        {
            WindowInfo info = GetWindowInfo(hwnd);
            bool blocked = IsBlocked(info.Process, info.Title);
            StringBuilder json = new StringBuilder();
            json.Append("{\"ts\":\"").Append(IsoNow()).Append("\",\"time\":").Append(NowMs());
            json.Append(",\"type\":\"scroll\",\"direction\":\"").Append(delta > 0 ? "up" : "down").Append("\"");
            json.Append(",\"x\":").Append(point.X).Append(",\"y\":").Append(point.Y);
            AppendWindowFields(json, info, blocked);
            json.Append("}");
            WriteRaw(json.ToString());
        }

        private static void CaptureKey(string key, string modJson)
        {
            WindowInfo info = GetFocusedWindowInfo();
            bool blocked = IsBlocked(info.Process, info.Title);
            StringBuilder json = new StringBuilder();
            json.Append("{\"ts\":\"").Append(IsoNow()).Append("\",\"time\":").Append(NowMs());
            json.Append(",\"type\":\"key\",\"key\":\"").Append(JsonEscape(key)).Append("\",\"modifiers\":").Append(modJson);
            AppendWindowFields(json, info, blocked);
            json.Append("}");
            WriteRaw(json.ToString());
        }

        private static void CaptureText()
        {
            WindowInfo info = GetFocusedWindowInfo();
            bool blocked = IsBlocked(info.Process, info.Title);
            StringBuilder json = new StringBuilder();
            json.Append("{\"ts\":\"").Append(IsoNow()).Append("\",\"time\":").Append(NowMs());
            json.Append(",\"type\":\"text-input\",\"redacted\":true");
            AppendWindowFields(json, info, blocked);
            json.Append("}");
            WriteRaw(json.ToString());
        }

        private static void AppendWindowFields(StringBuilder json, WindowInfo info, bool blocked)
        {
            json.Append(",\"process\":\"").Append(JsonEscape(info.Process)).Append("\"");
            json.Append(",\"window\":\"").Append(JsonEscape(blocked ? "[blocked]" : info.Process)).Append("\"");
            json.Append(",\"title\":\"").Append(JsonEscape(blocked ? "[blocked]" : info.Title)).Append("\"");
            json.Append(",\"hwnd\":").Append(info.Hwnd.ToInt64());
        }

        private static void SnapshotTick(int snapshotSeconds)
        {
            try
            {
                long now = NowMs();
                WindowInfo info = GetWindowInfo(GetForegroundWindow());
                string key = info.Process + "|" + info.Title;
                if (key == LastWindowKey && now - LastSnapshotMs < 30000) return;
                LastWindowKey = key;
                LastSnapshotMs = now;
                bool blocked = IsBlocked(info.Process, info.Title);
                StringBuilder json = new StringBuilder();
                json.Append("{\"ts\":\"").Append(IsoNow()).Append("\",\"time\":").Append(now);
                json.Append(",\"type\":\"window\"");
                AppendWindowFields(json, info, blocked);
                json.Append("}");
                WriteRaw(json.ToString());
            }
            catch { }
        }

        private static void IdleTick(int idleSeconds)
        {
            try
            {
                long now = NowMs();
                long idleMs = now - LastInputMs;
                if (!IdleLogged && idleMs > idleSeconds * 1000L)
                {
                    IdleLogged = true;
                    IdleStartedMs = LastInputMs;
                    WriteRaw("{\"ts\":\"" + IsoNow() + "\",\"time\":" + now + ",\"type\":\"idle\",\"durationMs\":" + idleMs + "}");
                }
                else if (IdleLogged && idleMs < 2000)
                {
                    IdleLogged = false;
                    WriteRaw("{\"ts\":\"" + IsoNow() + "\",\"time\":" + now + ",\"type\":\"active\",\"durationMs\":" + (LastInputMs - IdleStartedMs) + "}");
                }
            }
            catch { }
        }

        private static void StopTick()
        {
            try
            {
                if (File.Exists(StopPath))
                {
                    try { File.Delete(StopPath); } catch { }
                    if (MainThreadId != 0) PostThreadMessage(MainThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
                }
            }
            catch { }
        }

        private static WindowInfo GetFocusedWindowInfo()
        {
            try
            {
                AutomationElement focused = AutomationElement.FocusedElement;
                if (focused != null)
                {
                    int pid = focused.Current.ProcessId;
                    IntPtr hwnd = new IntPtr(focused.Current.NativeWindowHandle);
                    WindowInfo info = GetWindowInfo(hwnd);
                    if (string.IsNullOrEmpty(info.Process))
                    {
                        try { info.Process = Process.GetProcessById(pid).ProcessName; } catch { }
                    }
                    return info;
                }
            }
            catch { }
            return GetWindowInfo(GetForegroundWindow());
        }

        private static WindowInfo GetWindowInfo(IntPtr hwnd)
        {
            WindowInfo info = new WindowInfo();
            info.Hwnd = hwnd;
            try
            {
                StringBuilder title = new StringBuilder(512);
                GetWindowText(hwnd, title, title.Capacity);
                info.Title = title.ToString();
                uint pid;
                GetWindowThreadProcessId(hwnd, out pid);
                if (pid != 0)
                {
                    try { info.Process = Process.GetProcessById((int)pid).ProcessName; } catch { }
                }
            }
            catch { }
            return info;
        }

        private static string CaptureScreenshot(IntPtr hwnd, string process)
        {
            try
            {
                RECT rect;
                GetWindowRect(hwnd, out rect);
                int width = rect.Right - rect.Left;
                int height = rect.Bottom - rect.Top;
                int left = rect.Left;
                int top = rect.Top;
                if (width <= 0 || height <= 0)
                {
                    Rectangle virtualScreen = SystemInformation.VirtualScreen;
                    left = virtualScreen.Left;
                    top = virtualScreen.Top;
                    width = virtualScreen.Width;
                    height = virtualScreen.Height;
                }
                string name = DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + ".jpg";
                string fullPath = Path.Combine(ScreenshotRoot, name);
                using (Bitmap bitmap = new Bitmap(width, height))
                using (Graphics graphics = Graphics.FromImage(bitmap))
                {
                    graphics.CopyFromScreen(left, top, 0, 0, new Size(width, height));
                    bitmap.Save(fullPath, ImageFormat.Jpeg);
                }
                return "screenshots/" + name;
            }
            catch { return null; }
        }

        private static void WriteRaw(string json)
        {
            lock (Sync)
            {
                try { Writer.WriteLine(json); Writer.Flush(); } catch { }
            }
        }

        private static string Trim(string value, int max)
        {
            if (string.IsNullOrEmpty(value)) return "";
            return value.Length <= max ? value : value.Substring(0, max);
        }

        private static string JoinQuoted(List<string> values)
        {
            StringBuilder builder = new StringBuilder();
            for (int i = 0; i < values.Count; i++)
            {
                if (i > 0) builder.Append(",");
                builder.Append("\"").Append(JsonEscape(values[i])).Append("\"");
            }
            return builder.ToString();
        }

        private static string JsonEscape(string value)
        {
            if (string.IsNullOrEmpty(value)) return "";
            StringBuilder builder = new StringBuilder(value.Length + 16);
            foreach (char c in value)
            {
                switch (c)
                {
                    case '\\': builder.Append("\\\\"); break;
                    case '"': builder.Append("\\\""); break;
                    case '\n': builder.Append("\\n"); break;
                    case '\r': builder.Append("\\r"); break;
                    case '\t': builder.Append("\\t"); break;
                    default:
                        if (c < 32) builder.Append("\\u").Append(((int)c).ToString("x4"));
                        else builder.Append(c);
                        break;
                }
            }
            return builder.ToString();
        }

        private static string IsoNow()
        {
            return DateTimeOffset.Now.ToString("o");
        }

        private static long NowMs()
        {
            return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        }

        private class WindowInfo
        {
            public IntPtr Hwnd;
            public string Process = "";
            public string Title = "";
        }
    }
}
'@

$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
if (-not (Test-Path $framework)) {
  $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
}
$references = @(
  (Join-Path $framework 'System.dll'),
  (Join-Path $framework 'System.Core.dll'),
  (Join-Path $framework 'System.Drawing.dll'),
  (Join-Path $framework 'System.Windows.Forms.dll'),
  (Join-Path $framework 'WPF\WindowsBase.dll'),
  (Join-Path $framework 'WPF\UIAutomationClient.dll'),
  (Join-Path $framework 'WPF\UIAutomationTypes.dll')
) | Where-Object { Test-Path $_ }

Add-Type -TypeDefinition $source -ReferencedAssemblies $references
[WorkflowRecorder.Agent]::Run($OutFile, $ScreenshotDir, $StopFile, $IdleSeconds, $SnapshotSeconds, $BlocklistFile)


