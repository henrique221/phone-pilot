// Win32 calls for the borges-android tray icon: a process's window, its client area in physical pixels, and
// bringing it to the front.
using System;
using System.Runtime.InteropServices;

namespace BorgesAndroid.Tray {
    public static class Win {
        delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hWnd);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr hWnd, bool altTab);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int processId);

        [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }

        static readonly IntPtr PerMonitorAwareV2 = new IntPtr(-4);
        const uint GW_OWNER = 4;
        const int SW_RESTORE = 9;

        // The visible, titled, unowned top-level window of a process (scrcpy has one).
        public static IntPtr MainWindow(int pid) {
            IntPtr found = IntPtr.Zero;
            EnumWindows(delegate (IntPtr h, IntPtr l) {
                uint owner;
                GetWindowThreadProcessId(h, out owner);
                if (owner == (uint)pid && IsWindowVisible(h) && GetWindow(h, GW_OWNER) == IntPtr.Zero && GetWindowTextLength(h) > 0) {
                    found = h;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        // x, y, width, height of the client area in physical pixels, as scrcpy's --window-x/-y/-width/-height
        // take them. Null while minimized.
        public static int[] ClientArea(IntPtr hWnd) {
            if (hWnd == IntPtr.Zero || IsIconic(hWnd)) return null;
            IntPtr old = SetThreadDpiAwarenessContext(PerMonitorAwareV2);
            try {
                RECT r;
                POINT p = new POINT();
                if (!GetClientRect(hWnd, out r) || !ClientToScreen(hWnd, ref p)) return null;
                return new int[] { p.X, p.Y, r.Right - r.Left, r.Bottom - r.Top };
            } finally {
                if (old != IntPtr.Zero) SetThreadDpiAwarenessContext(old);
            }
        }

        // Windows lets a background process take the foreground only in some cases; SwitchToThisWindow is the
        // fallback when SetForegroundWindow is refused.
        public static bool Bring(IntPtr hWnd) {
            if (hWnd == IntPtr.Zero) return false;
            if (IsIconic(hWnd)) ShowWindow(hWnd, SW_RESTORE);
            if (SetForegroundWindow(hWnd)) return true;
            SwitchToThisWindow(hWnd, true);
            return GetForegroundWindow() == hWnd;
        }
    }
}
