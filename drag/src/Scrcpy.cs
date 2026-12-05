using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;

namespace BorgesAndroid.Drag {
    // Which phone a scrcpy window shows, and where its own drag and drop puts files.
    public sealed class ScrcpyTarget {
        public string Serial;
        public string PushTarget = ScrcpyArgs.DefaultPushTarget;
    }

    public static class ScrcpyArgs {
        public const string DefaultPushTarget = "/sdcard/Download/";

        [DllImport("shell32.dll", SetLastError = true)]
        static extern IntPtr CommandLineToArgvW([MarshalAs(UnmanagedType.LPWStr)] string cmdLine, out int numArgs);
        [DllImport("kernel32.dll")]
        static extern IntPtr LocalFree(IntPtr mem);

        // Splits a command line the way Windows programs read it.
        public static string[] Split(string commandLine) {
            int n;
            IntPtr argv = CommandLineToArgvW(commandLine, out n);
            if (argv == IntPtr.Zero) return new string[0];
            try {
                var args = new string[n];
                for (int i = 0; i < n; i++) args[i] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv, i * IntPtr.Size));
                return args;
            } finally {
                LocalFree(argv);
            }
        }

        public static ScrcpyTarget Read(IList<string> argv) {
            var target = new ScrcpyTarget();
            for (int i = 1; i < argv.Count; i++) {
                string a = argv[i];
                string next = i + 1 < argv.Count ? argv[i + 1] : null;
                if (Starts(a, "--serial=")) target.Serial = a.Substring(9);
                else if ((a == "--serial" || a == "-s") && next != null) { target.Serial = next; i++; }
                else if (Starts(a, "-s") && !Starts(a, "--") && a.Length > 2) target.Serial = a.Substring(2);
                else if (Starts(a, "--tcpip=")) { string host = a.Substring(8); target.Serial = host.Contains(":") ? host : host + ":5555"; }
                else if (Starts(a, "--push-target=")) target.PushTarget = Paths.Dir(a.Substring(14));
                else if (a == "--push-target" && next != null) { target.PushTarget = Paths.Dir(next); i++; }
            }
            return target;
        }

        static bool Starts(string s, string prefix) {
            return s.StartsWith(prefix, StringComparison.Ordinal);
        }
    }

    public static class WinArg {
        // One argument written so that Windows programs read it back unchanged.
        public static string Quote(string arg) {
            if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return arg;
            var sb = new StringBuilder("\"");
            for (int i = 0; ; i++) {
                int slashes = 0;
                while (i < arg.Length && arg[i] == '\\') { slashes++; i++; }
                if (i == arg.Length) { sb.Append('\\', slashes * 2); break; }
                if (arg[i] == '"') sb.Append('\\', slashes * 2 + 1).Append('"');
                else sb.Append('\\', slashes).Append(arg[i]);
            }
            return sb.Append('"').ToString();
        }

        public static string Join(IEnumerable<string> args) {
            return string.Join(" ", args.Select(a => Quote(a)));
        }
    }

    public static class AdbArgs {
        static readonly string[] WithValue = { "-s", "-t", "-H", "-P", "-L", "--one-device" };

        // The ids `adb devices` lists as ready, without the offline and unauthorized ones.
        public static List<string> Devices(string output) {
            var ids = new List<string>();
            foreach (var line in (output ?? "").Split('\n')) {
                var parts = line.TrimEnd('\r').Split('\t');
                if (parts.Length == 2 && parts[1] == "device") ids.Add(parts[0]);
            }
            return ids;
        }

        // The adb subcommand (push, shell...) after the global options, or null.
        public static string Command(IList<string> argv) {
            for (int i = 1; i < argv.Count; i++) {
                string a = argv[i];
                if (!a.StartsWith("-", StringComparison.Ordinal)) return a;
                if (Array.IndexOf(WithValue, a) >= 0) i++;
            }
            return null;
        }
    }
}
