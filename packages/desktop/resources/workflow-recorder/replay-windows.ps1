param(
  [Parameter(Mandatory = $true)][string]$PlanFile,
  [Parameter(Mandatory = $true)][string]$ResultFile,
  [string]$StopFile = ''
)

$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

namespace WorkflowReplay
{
    public static class Runner
    {
        private const int SW_RESTORE = 9;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        private const uint MOUSEEVENTF_WHEEL = 0x0800;

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

        [DllImport("user32.dll")]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetCursorPos(int x, int y);

        [DllImport("user32.dll")]
        private static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private static string StopPath = "";
        private static string Mode = "dry-run";
        private static int FromIndex = 0;
        private static List<int> Approved = new List<int>();
        private static Dictionary<string, string> Variables = new Dictionary<string, string>();

        public static void Run(string planFile, string resultFile, string stopFile)
        {
            try { SetProcessDPIAware(); } catch { }
            StopPath = stopFile ?? "";
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            serializer.MaxJsonLength = 16 * 1024 * 1024;
            Dictionary<string, object> plan = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(planFile, Encoding.UTF8));

            Mode = Str(plan, "mode", "dry-run");
            if (Mode != "run") Mode = "dry-run";
            FromIndex = Int(plan, "fromIndex", 0);
            object[] approvedRaw = Arr(plan, "approvedSteps");
            for (int i = 0; i < approvedRaw.Length; i++) Approved.Add(ToInt(approvedRaw[i], -1));
            Dictionary<string, object> varsRaw = Obj(plan, "variables");
            if (varsRaw != null)
            {
                foreach (KeyValuePair<string, object> pair in varsRaw)
                {
                    Variables[pair.Key] = pair.Value == null ? "" : Convert.ToString(pair.Value);
                }
            }

            object[] steps = Arr(plan, "steps");
            StringBuilder json = new StringBuilder();
            json.Append("{\"mode\":\"").Append(JsonEscape(Mode)).Append("\"");
            json.Append(",\"startedAt\":\"").Append(IsoNow()).Append("\"");
            json.Append(",\"fromIndex\":").Append(FromIndex);

            StringBuilder stepJson = new StringBuilder();
            int passed = 0, failed = 0, skipped = 0, awaitingCount = 0;
            string finalStatus = "success";
            int nextIndex = FromIndex;
            int awaitingIndex = -1;
            bool stopped = false;

            for (int i = 0; i < steps.Length; i++)
            {
                Dictionary<string, object> step = steps[i] as Dictionary<string, object>;
                if (step == null) continue;
                int index = Int(step, "index", i);
                if (index < FromIndex) continue;
                if (stepJson.Length > 0) stepJson.Append(",");

                if (stopped)
                {
                    AppendResult(stepJson, step, index, "skipped", "Stopped by user", 0, null);
                    skipped++;
                    continue;
                }
                if (!string.IsNullOrEmpty(StopPath) && File.Exists(StopPath))
                {
                    stopped = true;
                    finalStatus = "stopped";
                    AppendResult(stepJson, step, index, "skipped", "Stopped by user", 0, null);
                    skipped++;
                    continue;
                }

                string action = Str(step, "action", "");
                bool needsApproval = Bool(step, "humanApproval", false);
                string actionLower = action.ToLowerInvariant();
                if (actionLower == "window")
                {
                    skipStep(stepJson, step, index, ref skipped);
                    nextIndex = index + 1;
                    continue;
                }

                if ((Mode == "run" && actionLower == "branch") || (Mode == "run" && needsApproval && !Approved.Contains(index)))
                {
                    string reason = actionLower == "branch"
                        ? "Decision required: " + Str(step, "description", "")
                        : "Human approval required before this step";
                    AppendResult(stepJson, step, index, "awaiting_approval", reason, 0, null);
                    awaitingCount++;
                    finalStatus = "awaiting_approval";
                    awaitingIndex = index;
                    nextIndex = index;
                    break;
                }

                Stopwatch watch = Stopwatch.StartNew();
                string status = "fail";
                string detail = "";
                string selector = "";
                try
                {
                    switch (actionLower)
                    {
                        case "click":
                            DoClick(step, out status, out detail, out selector);
                            break;
                        case "type":
                            DoType(step, out status, out detail, out selector);
                            break;
                        case "key":
                            DoKey(step, out status, out detail, out selector);
                            break;
                        case "wait":
                            DoWait(step, out status, out detail);
                            break;
                        case "verify":
                            DoVerify(step, out status, out detail, out selector);
                            break;
                        case "scroll":
                            DoScroll(step, out status, out detail);
                            break;
                        case "branch":
                            status = "skipped";
                            detail = "Decision requires a human: " + Str(step, "description", "");
                            break;
                        default:
                            status = "fail";
                            detail = "Unsupported action: " + action;
                            break;
                    }
                }
                catch (Exception ex)
                {
                    status = "fail";
                    detail = ex.Message;
                }
                watch.Stop();
                AppendResult(stepJson, step, index, status, detail, watch.ElapsedMilliseconds, selector);
                if (status == "pass" || status == "needs_human") passed++;
                else if (status == "skipped") skipped++;
                else if (status == "fail") failed++;
                nextIndex = index + 1;

                if (Mode == "run" && actionLower != "wait" && status == "pass") Thread.Sleep(350);
            }

            if (finalStatus == "success" && failed > 0) finalStatus = "failed";
            json.Append(",\"status\":\"").Append(finalStatus).Append("\"");
            json.Append(",\"nextIndex\":").Append(nextIndex);
            json.Append(",\"awaitingIndex\":").Append(awaitingIndex);
            json.Append(",\"counts\":{\"pass\":").Append(passed).Append(",\"fail\":").Append(failed)
                .Append(",\"skipped\":").Append(skipped).Append(",\"awaiting\":").Append(awaitingCount).Append("}");
            json.Append(",\"steps\":[").Append(stepJson.ToString()).Append("]");
            json.Append(",\"finishedAt\":\"").Append(IsoNow()).Append("\"}");
            File.WriteAllText(resultFile, json.ToString(), new UTF8Encoding(false));
        }

        private static void skipStep(StringBuilder stepJson, Dictionary<string, object> step, int index, ref int skipped)
        {
            skipped++;
            AppendResult(stepJson, step, index, "skipped", "Window context step (no action needed)", 0, null);
        }

        private static void AppendResult(StringBuilder sb, Dictionary<string, object> step, int index, string status, string detail, long durationMs, string selector)
        {
            sb.Append("{\"index\":").Append(index);
            sb.Append(",\"action\":\"").Append(JsonEscape(Str(step, "action", ""))).Append("\"");
            sb.Append(",\"description\":\"").Append(JsonEscape(Str(step, "description", ""))).Append("\"");
            sb.Append(",\"status\":\"").Append(JsonEscape(status)).Append("\"");
            sb.Append(",\"detail\":\"").Append(JsonEscape(detail ?? "")).Append("\"");
            sb.Append(",\"selector\":\"").Append(JsonEscape(selector ?? "")).Append("\"");
            sb.Append(",\"durationMs\":").Append(durationMs).Append("}");
        }

        private static void DoClick(Dictionary<string, object> step, out string status, out string detail, out string selector)
        {
            status = "fail"; detail = ""; selector = "";
            Found found = LocateTarget(step, 2500);
            if (found == null)
            {
                detail = "Target not found";
                return;
            }
            AutomationElement element = found.Element;
            AutomationElement.AutomationElementInformation info = element.Current;
            selector = found.Selector;
            if (!info.IsEnabled)
            {
                detail = "Target is disabled";
                return;
            }
            string label = Describe(found);
            if (Mode != "run")
            {
                status = "pass";
                detail = "Located " + label + " (dry-run, no click)";
                return;
            }
            Point point;
            if (!TryClickPoint(element, found.Hwnd, out point))
            {
                detail = "Target has no clickable bounds";
                return;
            }
            string button = Str(step, "button", "left");
            if (button != "right") button = "left";
            ClickAt(point, button);
            status = "pass";
            detail = "Clicked " + label + " at " + point.X + "," + point.Y;
        }

        private static void DoType(Dictionary<string, object> step, out string status, out string detail, out string selector)
        {
            status = "fail"; detail = ""; selector = "";
            Found found = LocateTarget(step, 2500);
            if (found == null)
            {
                detail = "Target not found";
                return;
            }
            AutomationElement element = found.Element;
            AutomationElement.AutomationElementInformation info = element.Current;
            selector = found.Selector;
            if (info.IsPassword)
            {
                detail = "Refused: password fields are never filled automatically";
                return;
            }
            string value = ResolveValue(step);
            if (value == null)
            {
                detail = "Missing input value or variable: " + Str(step, "value", "");
                return;
            }
            string label = Describe(found);
            if (Mode != "run")
            {
                status = "pass";
                detail = "Located " + label + " (dry-run, would type " + value.Length + " chars)";
                return;
            }
            bool wrote = false;
            try
            {
                object patternObj;
                if (element.TryGetCurrentPattern(ValuePattern.Pattern, out patternObj))
                {
                    ValuePattern pattern = (ValuePattern)patternObj;
                    if (!pattern.Current.IsReadOnly)
                    {
                        pattern.SetValue(value);
                        wrote = true;
                    }
                }
            }
            catch { wrote = false; }

            if (!wrote)
            {
                Point point;
                if (!TryClickPoint(element, found.Hwnd, out point))
                {
                    detail = "Target has no clickable bounds for typing";
                    return;
                }
                ClickAt(point, "left");
                Thread.Sleep(180);
                try
                {
                    Clipboard.SetText(value);
                    SendKeys.SendWait("^a");
                    Thread.Sleep(60);
                    SendKeys.SendWait("^v");
                    Thread.Sleep(150);
                    wrote = true;
                }
                catch (Exception ex)
                {
                    detail = "Typing failed: " + ex.Message;
                    return;
                }
            }
            status = "pass";
            detail = "Filled " + label + " with " + value.Length + " chars";
        }

        private static void DoKey(Dictionary<string, object> step, out string status, out string detail, out string selector)
        {
            status = "fail"; detail = ""; selector = "";
            string key = Str(step, "key", "");
            if (key.Length == 0)
            {
                string desc = Str(step, "description", "");
                int idx = desc.IndexOf("Enter", StringComparison.OrdinalIgnoreCase);
                if (idx < 0) idx = desc.IndexOf("Tab", StringComparison.OrdinalIgnoreCase);
                if (idx >= 0) key = desc.Substring(idx).Trim().Split(' ')[0];
            }
            string send = BuildSendKeys(key, Arr(step, "modifiers"));
            if (send.Length == 0)
            {
                detail = "Unknown key: " + key;
                return;
            }
            Dictionary<string, object> targetObj = Obj(step, "target");
            if (targetObj != null)
            {
                Found found = LocateTarget(step, 1200);
                if (found != null)
                {
                    selector = found.Selector;
                    if (Mode == "run")
                    {
                        try { found.Element.SetFocus(); } catch { }
                    }
                }
            }
            if (Mode != "run")
            {
                status = "pass";
                detail = "Dry-run: would press " + key;
                return;
            }
            try
            {
                if (string.IsNullOrEmpty(selector))
                {
                    IntPtr fg = GetForegroundWindow();
                    if (fg != IntPtr.Zero) SetForegroundWindow(fg);
                }
                SendKeys.SendWait(send);
            }
            catch (Exception ex)
            {
                detail = "Key failed: " + ex.Message;
                return;
            }
            status = "pass";
            detail = "Pressed " + key;
        }

        private static void DoWait(Dictionary<string, object> step, out string status, out string detail)
        {
            status = "pass"; detail = "";
            int ms = Int(step, "waitMs", 800);
            if (ms < 0) ms = 0;
            if (ms > 10000) ms = 10000;
            if (Mode == "run") Thread.Sleep(ms);
            detail = (Mode == "run" ? "Waited " : "Dry-run: would wait ") + ms + "ms";
        }

        private static void DoScroll(Dictionary<string, object> step, out string status, out string detail)
        {
            status = "pass"; detail = "";
            string desc = Str(step, "description", "").ToLowerInvariant();
            bool up = desc.IndexOf("up", StringComparison.Ordinal) >= 0 && desc.IndexOf("down", StringComparison.Ordinal) < 0;
            if (Mode != "run")
            {
                detail = up ? "Dry-run: would scroll up" : "Dry-run: would scroll down";
                return;
            }
            uint delta = up ? 360u : unchecked((uint)(-360));
            mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta, UIntPtr.Zero);
            Thread.Sleep(200);
            detail = up ? "Scrolled up" : "Scrolled down";
        }

        private static void DoVerify(Dictionary<string, object> step, out string status, out string detail, out string selector)
        {
            status = "fail"; detail = ""; selector = "";
            string expected = Str(step, "verifyText", "");
            Dictionary<string, object> targetObj = Obj(step, "target");
            if (targetObj != null)
            {
                Found found = LocateTarget(step, 2500);
                if (found == null)
                {
                    detail = "Verification target not found";
                    return;
                }
                selector = found.Selector;
                status = "pass";
                detail = "Verified " + Describe(found);
                return;
            }
            if (expected.Length == 0)
            {
                detail = "No verification text available";
                return;
            }
            if (Mode != "run")
            {
                status = "pass";
                detail = "Dry-run: will verify text: " + expected;
                selector = "Name~" + expected;
                return;
            }
            List<AutomationElement> roots = CandidateWindows(Str(step, "app", ""), Str(step, "window", ""));
            if (roots.Count == 0)
            {
                detail = "No window available for verification";
                return;
            }
            for (int r = 0; r < roots.Count; r++)
            {
                List<AutomationElement> elements = SafeDescendants(roots[r]);
                for (int i = 0; i < elements.Count; i++)
                {
                    AutomationElement.AutomationElementInformation info = elements[i].Current;
                    string name = info.Name ?? "";
                    string val = ReadValue(elements[i]);
                    if (name.IndexOf(expected, StringComparison.OrdinalIgnoreCase) >= 0 || val.IndexOf(expected, StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        status = "pass";
                        detail = "Found verification text: " + expected;
                        selector = "Name~" + expected;
                        return;
                    }
                }
            }
            detail = "Verification text not found: " + expected;
        }

        // ---------- target location ----------

        private class Found
        {
            public AutomationElement Element;
            public IntPtr Hwnd;
            public int Score;
            public string WindowTitle = "";
            public string Process = "";
            public string Selector = "";
        }

        private static string SelectorOf(AutomationElement el)
        {
            try
            {
                AutomationElement.AutomationElementInformation info = el.Current;
                string role = info.ControlType == null ? "" : info.ControlType.ProgrammaticName.Replace("ControlType.", "");
                return BuildSelector(role, info.Name ?? "", info.AutomationId ?? "");
            }
            catch { return ""; }
        }

        private static string BuildSelector(string role, string name, string automationId)
        {
            StringBuilder sb = new StringBuilder();
            if (!string.IsNullOrEmpty(role)) sb.Append(role);
            if (!string.IsNullOrEmpty(name)) { if (sb.Length > 0) sb.Append(" "); sb.Append("\"").Append(name).Append("\""); }
            if (!string.IsNullOrEmpty(automationId)) { if (sb.Length > 0) sb.Append(" "); sb.Append("[").Append(automationId).Append("]"); }
            return sb.ToString();
        }

        private static Found LocateTarget(Dictionary<string, object> step, int timeoutMs)
        {
            if (Mode != "run" && timeoutMs > 700) timeoutMs = 700;
            Dictionary<string, object> target = Obj(step, "target");
            string app = Str(step, "app", "");
            string windowTitle = Str(step, "window", "");
            string role = target != null ? Str(target, "role", "") : "";
            string name = target != null ? Str(target, "name", "") : "";
            string automationId = target != null ? Str(target, "automationId", "") : "";

            if (target == null || (role.Length == 0 && name.Length == 0 && automationId.Length == 0))
            {
                // No selector recorded: fall back to the active window as the context.
                IntPtr fg = GetForegroundWindow();
                if (fg == IntPtr.Zero) return null;
                try
                {
                    AutomationElement fe = AutomationElement.FromHandle(fg);
                    Found self = new Found();
                    self.Element = fe;
                    self.Hwnd = fg;
                    self.Score = 1;
                    self.WindowTitle = SafeTitle(fe);
                    return self;
                }
                catch { return null; }
            }

            Stopwatch watch = Stopwatch.StartNew();
            while (true)
            {
                Found best = null;
                List<WindowRef> windows = CandidateWindowRefs(app, windowTitle);
                for (int w = 0; w < windows.Count; w++)
                {
                    WindowRef win = windows[w];
                    try
                    {
                        AutomationElement root = win.Element;
                        List<AutomationElement> elements = SafeDescendants(root);
                        for (int i = 0; i < elements.Count; i++)
                        {
                            AutomationElement el = elements[i];
                            int score = ScoreElement(el, role, name, automationId);
                            if (score <= 0) continue;
                            try
                            {
                                if (el.Current.IsOffscreen) score -= 5;
                            }
                            catch { }
                            score += win.Score;
                            if (best == null || score > best.Score)
                            {
                                Found found = new Found();
                                found.Element = el;
                                found.Hwnd = win.Hwnd;
                                found.Score = score;
                                found.WindowTitle = win.Title;
                                found.Process = win.Process;
                                found.Selector = SelectorOf(el);
                                best = found;
                            }
                        }
                    }
                    catch { }
                }
                if (best != null) return best;
                if (watch.ElapsedMilliseconds >= timeoutMs) return null;
                Thread.Sleep(400);
            }
        }

        private static int ScoreElement(AutomationElement el, string role, string name, string automationId)
        {
            string elId = "";
            string elName = "";
            string elRole = "";
            try
            {
                AutomationElement.AutomationElementInformation info = el.Current;
                elId = info.AutomationId ?? "";
                elName = info.Name ?? "";
                elRole = info.ControlType == null ? "" : info.ControlType.ProgrammaticName.Replace("ControlType.", "");
            }
            catch { return 0; }

            bool roleOk = role.Length == 0 || string.Equals(elRole, role, StringComparison.OrdinalIgnoreCase);
            bool idOk = automationId.Length > 0 && string.Equals(elId, automationId, StringComparison.Ordinal);
            bool nameExact = name.Length > 0 && string.Equals(elName, name, StringComparison.OrdinalIgnoreCase);
            bool nameContains = name.Length > 0 && elName.IndexOf(name, StringComparison.OrdinalIgnoreCase) >= 0;

            if (idOk && nameExact) return 100;
            if (idOk) return 90;
            if (nameExact && roleOk) return 85;
            if (nameExact) return 80;
            if (nameContains && roleOk && name.Length >= 2) return 60;
            if (nameContains && name.Length >= 2) return 50;
            return 0;
        }

        private class WindowRef
        {
            public IntPtr Hwnd;
            public string Title = "";
            public string Process = "";
            public int Score;
            public AutomationElement Element;
        }

        private static List<WindowRef> CandidateWindowRefs(string app, string recordedTitle)
        {
            List<WindowRef> result = new List<WindowRef>();
            Dictionary<uint, string> pidToName = new Dictionary<uint, string>();
            try
            {
                Process[] processes = Process.GetProcesses();
                for (int i = 0; i < processes.Length; i++)
                {
                    try { pidToName[(uint)processes[i].Id] = processes[i].ProcessName; } catch { }
                }
            }
            catch { }

            IntPtr foreground = GetForegroundWindow();
            string appLower = (app ?? "").Trim().ToLowerInvariant();
            EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                try
                {
                    if (!IsWindowVisible(hWnd)) return true;
                    int len = GetWindowTextLength(hWnd);
                    if (len <= 0) return true;
                    uint pid;
                    GetWindowThreadProcessId(hWnd, out pid);
                    string procName = pidToName.ContainsKey(pid) ? pidToName[pid] : "";
                    string procLower = procName.ToLowerInvariant();
                    bool appMatch = appLower.Length == 0
                        || procLower == appLower
                        || (procLower.Length > 0 && appLower.Length >= 3 && (procLower.Contains(appLower) || appLower.Contains(procLower)));
                    if (!appMatch) return true;
                    StringBuilder title = new StringBuilder(len + 2);
                    GetWindowText(hWnd, title, title.Capacity);
                    string titleText = title.ToString();
                    if (titleText.Length == 0) return true;
                    WindowRef r = new WindowRef();
                    r.Hwnd = hWnd;
                    r.Title = titleText;
                    r.Process = procName;
                    r.Score = TitleScore(recordedTitle, titleText) + (hWnd == foreground ? 6 : 0);
                    try { r.Element = AutomationElement.FromHandle(hWnd); } catch { r.Element = null; }
                    if (r.Element != null) result.Add(r);
                }
                catch { }
                return true;
            }, IntPtr.Zero);
            result.Sort(delegate(WindowRef a, WindowRef b) { return b.Score.CompareTo(a.Score); });
            return result;
        }

        private static List<AutomationElement> CandidateWindows(string app, string recordedTitle)
        {
            List<WindowRef> refs = CandidateWindowRefs(app, recordedTitle);
            List<AutomationElement> list = new List<AutomationElement>();
            for (int i = 0; i < refs.Count; i++) list.Add(refs[i].Element);
            if (list.Count == 0)
            {
                IntPtr fg = GetForegroundWindow();
                if (fg != IntPtr.Zero)
                {
                    try { list.Add(AutomationElement.FromHandle(fg)); } catch { }
                }
            }
            return list;
        }

        private static int TitleScore(string recorded, string actual)
        {
            string a = NormalizeTitle(recorded);
            string b = NormalizeTitle(actual);
            if (a.Length == 0) return 0;
            if (a == b) return 40;
            if (b.IndexOf(a, StringComparison.OrdinalIgnoreCase) >= 0) return 30;
            if (a.IndexOf(b, StringComparison.OrdinalIgnoreCase) >= 0) return 24;
            string[] parts = a.Split(new char[] { ' ', '-', '_', '|', '/', ':' }, StringSplitOptions.RemoveEmptyEntries);
            int hits = 0;
            for (int i = 0; i < parts.Length; i++)
            {
                if (parts[i].Length >= 2 && b.IndexOf(parts[i], StringComparison.OrdinalIgnoreCase) >= 0) hits++;
            }
            return Math.Min(20, hits * 5);
        }

        private static string NormalizeTitle(string value)
        {
            if (string.IsNullOrEmpty(value)) return "";
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                if (char.IsLetterOrDigit(c)) sb.Append(char.ToLowerInvariant(c));
            }
            return sb.ToString();
        }

        private static List<AutomationElement> SafeDescendants(AutomationElement root)
        {
            List<AutomationElement> list = new List<AutomationElement>();
            try
            {
                AutomationElementCollection all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
                int count = Math.Min(all.Count, 5000);
                for (int i = 0; i < count; i++) list.Add(all[i]);
            }
            catch { }
            return list;
        }

        private static string ReadValue(AutomationElement el)
        {
            try
            {
                object patternObj;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out patternObj))
                {
                    return ((ValuePattern)patternObj).Current.Value ?? "";
                }
            }
            catch { }
            return "";
        }

        private static string SafeTitle(AutomationElement el)
        {
            try { return el.Current.Name ?? ""; } catch { return ""; }
        }

        private static string Describe(Found found)
        {
            string role = "";
            string name = "";
            string id = "";
            try
            {
                AutomationElement.AutomationElementInformation info = found.Element.Current;
                role = info.ControlType == null ? "" : info.ControlType.ProgrammaticName.Replace("ControlType.", "");
                name = info.Name ?? "";
                id = info.AutomationId ?? "";
            }
            catch { }
            StringBuilder sb = new StringBuilder();
            sb.Append(role.Length > 0 ? role : "Element");
            if (name.Length > 0) sb.Append(" \"").Append(name).Append("\"");
            if (id.Length > 0) sb.Append(" [").Append(id).Append("]");
            if (found.WindowTitle.Length > 0) sb.Append(" in \"").Append(found.WindowTitle).Append("\"");
            return sb.ToString();
        }

        private static bool TryClickPoint(AutomationElement element, IntPtr hwnd, out Point point)
        {
            point = Point.Empty;
            try
            {
                object scrollObj;
                if (element.TryGetCurrentPattern(ScrollItemPattern.Pattern, out scrollObj))
                {
                    try { ((ScrollItemPattern)scrollObj).ScrollIntoView(); Thread.Sleep(120); } catch { }
                }
            }
            catch { }
            try
            {
                if (hwnd != IntPtr.Zero)
                {
                    if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
                    SetForegroundWindow(hwnd);
                    Thread.Sleep(120);
                }
            }
            catch { }
            try
            {
                System.Windows.Rect rect = element.Current.BoundingRectangle;
                if (rect.IsEmpty || rect.Width <= 1 || rect.Height <= 1) return false;
                int x = (int)(rect.X + rect.Width / 2);
                int y = (int)(rect.Y + rect.Height / 2);
                System.Windows.Rect screen = new System.Windows.Rect(SystemInformation.VirtualScreen.Left, SystemInformation.VirtualScreen.Top, SystemInformation.VirtualScreen.Width, SystemInformation.VirtualScreen.Height);
                if (!screen.Contains(new System.Windows.Point(x, y))) return false;
                point = new Point(x, y);
                return true;
            }
            catch { return false; }
        }

        private static void ClickAt(Point point, string button)
        {
            SetCursorPos(point.X, point.Y);
            Thread.Sleep(60);
            if (button == "right")
            {
                mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, UIntPtr.Zero);
                Thread.Sleep(40);
                mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, UIntPtr.Zero);
            }
            else
            {
                mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
                Thread.Sleep(40);
                mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            }
        }

        private static string ResolveValue(Dictionary<string, object> step)
        {
            string raw = Str(step, "value", "");
            if (raw.Length == 0) return null;
            string result = raw;
            int guard = 0;
            while (guard < 5)
            {
                guard++;
                int start = result.IndexOf("{{", StringComparison.Ordinal);
                if (start < 0) break;
                int end = result.IndexOf("}}", start + 2, StringComparison.Ordinal);
                if (end < 0) break;
                string key = result.Substring(start + 2, end - start - 2).Trim();
                string value;
                if (!Variables.TryGetValue(key, out value)) return null;
                result = result.Substring(0, start) + value + result.Substring(end + 2);
            }
            // Single-brace placeholders such as {订单号}
            int s2 = result.IndexOf('{');
            int e2 = result.IndexOf('}');
            if (s2 >= 0 && e2 > s2 && result.IndexOf("{{", StringComparison.Ordinal) < 0)
            {
                string key = result.Substring(s2 + 1, e2 - s2 - 1).Trim();
                string value;
                if (Variables.TryGetValue(key, out value))
                {
                    result = result.Substring(0, s2) + value + result.Substring(e2 + 1);
                }
            }
            return result;
        }

        private static string BuildSendKeys(string key, object[] modifiers)
        {
            string prefix = "";
            if (modifiers != null)
            {
                for (int i = 0; i < modifiers.Length; i++)
                {
                    string mod = Convert.ToString(modifiers[i] ?? "").ToLowerInvariant();
                    if (mod == "ctrl" || mod == "control") prefix += "^";
                    else if (mod == "shift") prefix += "+";
                    else if (mod == "alt") prefix += "%";
                }
            }
            string token = KeyToken(key);
            if (token.Length == 0) return "";
            return prefix + token;
        }

        private static string KeyToken(string key)
        {
            if (string.IsNullOrEmpty(key)) return "";
            string k = key.Trim();
            string lower = k.ToLowerInvariant();
            if (lower == "enter" || lower == "return") return "{ENTER}";
            if (lower == "tab") return "{TAB}";
            if (lower == "esc" || lower == "escape") return "{ESC}";
            if (lower == "space" || lower == "spacebar") return " ";
            if (lower == "backspace" || lower == "back") return "{BACKSPACE}";
            if (lower == "delete" || lower == "del") return "{DEL}";
            if (lower == "insert" || lower == "ins") return "{INSERT}";
            if (lower == "home") return "{HOME}";
            if (lower == "end") return "{END}";
            if (lower == "pageup" || lower == "pgup") return "{PGUP}";
            if (lower == "pagedown" || lower == "pgdn") return "{PGDN}";
            if (lower == "up" || lower == "arrowup") return "{UP}";
            if (lower == "down" || lower == "arrowdown") return "{DOWN}";
            if (lower == "left" || lower == "arrowleft") return "{LEFT}";
            if (lower == "right" || lower == "arrowright") return "{RIGHT}";
            if (lower.Length >= 2 && lower[0] == 'f')
            {
                int n;
                if (int.TryParse(lower.Substring(1), out n) && n >= 1 && n <= 12) return "{F" + n + "}";
            }
            if (k.Length == 1) return k;
            return "";
        }

        // ---------- JSON helpers ----------

        private static string Str(Dictionary<string, object> obj, string key, string fallback)
        {
            if (obj == null || !obj.ContainsKey(key) || obj[key] == null) return fallback;
            string value = Convert.ToString(obj[key]);
            return value ?? fallback;
        }

        private static int Int(Dictionary<string, object> obj, string key, int fallback)
        {
            if (obj == null || !obj.ContainsKey(key) || obj[key] == null) return fallback;
            return ToInt(obj[key], fallback);
        }

        private static int ToInt(object value, int fallback)
        {
            try { return Convert.ToInt32(value); } catch { return fallback; }
        }

        private static bool Bool(Dictionary<string, object> obj, string key, bool fallback)
        {
            if (obj == null || !obj.ContainsKey(key) || obj[key] == null) return fallback;
            try { return Convert.ToBoolean(obj[key]); } catch { return fallback; }
        }

        private static Dictionary<string, object> Obj(Dictionary<string, object> obj, string key)
        {
            if (obj == null || !obj.ContainsKey(key)) return null;
            return obj[key] as Dictionary<string, object>;
        }

        private static object[] Arr(Dictionary<string, object> obj, string key)
        {
            if (obj == null || !obj.ContainsKey(key) || obj[key] == null) return new object[0];
            object[] arr = obj[key] as object[];
            if (arr != null) return arr;
            ArrayList list = obj[key] as ArrayList;
            if (list != null) return list.ToArray();
            return new object[0];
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
  (Join-Path $framework 'System.Web.Extensions.dll'),
  (Join-Path $framework 'WPF\WindowsBase.dll'),
  (Join-Path $framework 'WPF\UIAutomationClient.dll'),
  (Join-Path $framework 'WPF\UIAutomationTypes.dll')
) | Where-Object { Test-Path $_ }

Add-Type -TypeDefinition $source -ReferencedAssemblies $references
[WorkflowReplay.Runner]::Run($PlanFile, $ResultFile, $StopFile)
