using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Management;
using System.Threading;

namespace BorgesAndroid.Drag {
    // Finds every scrcpy window (the tray's, an agent's, one opened by hand) and keeps a DropDates for each.
    sealed class Watcher {
        readonly Options options;
        readonly AdbFinder adb;
        readonly Dictionary<IntPtr, DropDates> watched = new Dictionary<IntPtr, DropDates>();
        readonly HashSet<IntPtr> ignored = new HashSet<IntPtr>();
        string scanError, adbExe, adbProblem;

        public Watcher(Options options) {
            this.options = options;
            adb = new AdbFinder(options.Home);
        }

        // Every 2 s until the quit event: each window that shows has its push folder looked at. A scan that fails is
        // logged and the next one runs anyway, because nothing restarts this program before the next sign-in.
        public void Run(WaitHandle quit) {
            Loop.Every(Scan, quit, 2000, Report);
        }

        // Logged once, until a scan goes through again.
        void Report(Exception e) {
            if (e.Message != scanError) Log.Error("varredura: " + e);
            scanError = e.Message;
        }

        void Scan() {
            var seen = new HashSet<IntPtr>();
            foreach (var process in Process.GetProcessesByName("scrcpy")) {
                using (process) {
                    IntPtr window = Native.MainWindow(process.Id);
                    if (window == IntPtr.Zero) continue;
                    seen.Add(window);
                    if (!watched.ContainsKey(window) && !ignored.Contains(window)) Attach(window, process.Id);
                }
            }
            foreach (var window in watched.Keys.Where(w => !seen.Contains(w)).ToList()) watched.Remove(window);
            ignored.RemoveWhere(w => !seen.Contains(w));
            foreach (var pair in watched)
                if (Native.Shown(pair.Key)) pair.Value.Tick();
            scanError = null;
        }

        void Attach(IntPtr window, int pid) {
            try {
                string cmd = CommandLine(pid);
                if (cmd == null) return;
                var target = ScrcpyArgs.Read(ScrcpyArgs.Split(cmd));
                string exe = CurrentAdb();
                string serial = target.Serial ?? OnlyPhone(exe);
                if (serial == null) Log.Info("scrcpy " + pid + " sem --serial, e o adb não mostra um celular só: fica sem acerto de data");
                if (serial == null || (options.Serial != null && serial != options.Serial)) {
                    ignored.Add(window);
                    return;
                }
                string dir = Paths.Dir(options.Folder ?? target.PushTarget); // a test copy watches its own folder
                watched[window] = new DropDates(new Phone(new Adb(serial, exe)), dir, serial, Pushes.Running, Thread.Sleep);
                Log.Info("janela de " + serial + " (scrcpy " + pid + "): data de agora no que chegar em " + dir);
            } catch (Exception e) {
                ignored.Add(window);
                Log.Error("scrcpy " + pid + ": " + e);
            }
        }

        // Looked up again for each new window, so a change in config.json counts without a restart. A different adb is
        // logged, and so is a config.json that cannot be read, once.
        string CurrentAdb() {
            string problem;
            string exe = adb.Find(out problem);
            if (problem != null && problem != adbProblem) Log.Error(problem);
            adbProblem = problem;
            if (exe != adbExe) Log.Info("adb: " + exe);
            adbExe = exe;
            return exe;
        }

        static string CommandLine(int pid) {
            using (var search = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId = " + pid))
            using (var rows = search.Get()) {
                foreach (ManagementObject row in rows)
                    using (row) return row["CommandLine"] as string;
            }
            return null;
        }

        // The phone a scrcpy without --serial shows: the only one adb sees, or null when there are none or several.
        static string OnlyPhone(string exe) {
            var ids = Adb.Devices(exe);
            return ids.Count == 1 ? ids[0] : null;
        }
    }
}
