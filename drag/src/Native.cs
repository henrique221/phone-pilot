using System;
using System.Runtime.InteropServices;

namespace BorgesAndroid.Drag {
    // Win32 calls for finding scrcpy's windows and telling whether one is on screen.
    static class Native {
        delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
        [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hWnd);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int value, int size);

        const uint GW_OWNER = 4;
        const int DWMWA_CLOAKED = 14;

        // The visible, titled, unowned top-level window of a process (scrcpy has one).
        public static IntPtr MainWindow(int pid) {
            IntPtr found = IntPtr.Zero;
            EnumWindows((h, l) => {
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

        // Where files can be dropped on it: not minimized, and not hidden by the shell (as on another virtual desktop).
        // Full screen counts.
        public static bool Shown(IntPtr hWnd) {
            return IsWindowVisible(hWnd) && !IsIconic(hWnd) && !Cloaked(hWnd);
        }

        static bool Cloaked(IntPtr hWnd) {
            int cloaked;
            return DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0;
        }
    }
}
