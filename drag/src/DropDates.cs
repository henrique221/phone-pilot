using System;
using System.Collections.Generic;
using System.Management;
using System.Threading.Tasks;

namespace BorgesAndroid.Drag {
    // The phone side DropDates needs; Phone is the real one.
    public interface IDropPhone {
        string DirStamp(IEnumerable<string> dirs);
        int FixMisdated(IEnumerable<string> dirs, long since);
        long Now();
    }

    // scrcpy's own drag and drop is a plain adb push, which keeps the PC's old file date, so the file lands far down
    // the gallery. This dates such files now, in the push folder of one phone window.
    public sealed class DropDates {
        readonly IDropPhone phone;
        readonly string[] dirs;
        readonly string label;
        readonly Func<bool> pushing;
        readonly Action<int> sleep;
        string lastStamp, lastError;
        Task running = Task.FromResult(0);

        public DropDates(IDropPhone phone, string dir, string label, Func<bool> pushing, Action<int> sleep) {
            this.phone = phone;
            dirs = new[] { Paths.Dir(dir) };
            this.label = label;
            this.pushing = pushing;
            this.sleep = sleep;
        }

        // When the folder changed since the last look that went through, waits until no adb push runs on this PC
        // (30 min at most), then dates now what arrived there in the last hour. Returns how many.
        public int Look() {
            string stamp = phone.DirStamp(dirs);
            if (stamp == lastStamp) return 0;
            for (int i = 0; i < 1800 && pushing(); i++) sleep(1000);
            int n = phone.FixMisdated(dirs, phone.Now() - 3600);
            lastStamp = stamp;
            return n;
        }

        // One look on a worker thread, unless the last one still runs; called every few seconds while the window shows.
        public void Tick() {
            if (!running.IsCompleted) return;
            running = Task.Run(() => {
                try {
                    int n = Look();
                    lastError = null;
                    if (n > 0) Log.Info(label + ": " + n + (n == 1 ? " arquivo" : " arquivos") + " em " + dirs[0] + " com a data de agora");
                } catch (Exception e) {
                    string text = label + ": " + e.Message;
                    if (text != lastError) Log.Error(text);
                    lastError = text;
                }
            });
        }
    }

    // Whether an adb push runs on this PC now: scrcpy's own drag and drop, an agent's push_media.
    public static class Pushes {
        public static bool Running() {
            using (var search = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE Name = 'adb.exe'"))
            using (var rows = search.Get()) {
                foreach (ManagementObject row in rows) {
                    using (row) {
                        string cmd = row["CommandLine"] as string;
                        if (cmd != null && AdbArgs.Command(ScrcpyArgs.Split(cmd)) == "push") return true;
                    }
                }
            }
            return false;
        }
    }
}
