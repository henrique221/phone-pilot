using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

namespace BorgesAndroid.Drag {
    public sealed class AdbException : Exception {
        public AdbException(string message) : base(message) { }
    }

    // adb for one phone, run with the adb.exe AdbFinder picked.
    public sealed class Adb {
        public readonly string Exe, Serial;

        public Adb(string serial, string exe) {
            Serial = serial;
            Exe = exe;
        }

        // The phones this adb lists as ready.
        public static List<string> Devices(string exe) {
            return AdbArgs.Devices(Encoding.UTF8.GetString(Run(exe, "devices", 10000, new[] { "devices" })));
        }

        public string Shell(string command, int timeoutMs = 30000) {
            return Encoding.UTF8.GetString(Run(timeoutMs, "shell", command));
        }

        byte[] Run(int timeoutMs, params string[] args) {
            return Run(Exe, args[0], timeoutMs, WithSerial(args));
        }

        string[] WithSerial(string[] args) {
            var all = new string[args.Length + 2];
            all[0] = "-s";
            all[1] = Serial;
            Array.Copy(args, 0, all, 2, args.Length);
            return all;
        }

        // adb <args>: its stdout, or an AdbException with the end of what it said.
        static byte[] Run(string exe, string what, int timeoutMs, string[] args) {
            var info = new ProcessStartInfo(exe, WinArg.Join(args)) {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
                RedirectStandardOutput = true, RedirectStandardError = true, StandardErrorEncoding = Encoding.UTF8,
            };
            Process p;
            try {
                p = Process.Start(info);
            } catch (Win32Exception e) {
                throw new AdbException("não deu para abrir " + exe + ": " + e.Message);
            }
            using (p) {
                p.StandardInput.Close();
                var stdout = new MemoryStream();
                Task copy = p.StandardOutput.BaseStream.CopyToAsync(stdout);
                Task<string> stderr = p.StandardError.ReadToEndAsync();
                if (!p.WaitForExit(timeoutMs)) {
                    try { p.Kill(); } catch (InvalidOperationException) { }
                    throw new AdbException("adb " + what + " passou de " + timeoutMs / 1000 + " s");
                }
                Task.WaitAll(new Task[] { copy, stderr }, 5000);
                if (p.ExitCode != 0) {
                    string said = stderr.IsCompleted && stderr.Result.Trim().Length > 0 ? stderr.Result : Encoding.UTF8.GetString(stdout.ToArray());
                    throw new AdbException(Tail(said, 300));
                }
                return stdout.ToArray();
            }
        }

        static string Tail(string s, int n) {
            s = (s ?? "").Trim();
            return s.Length <= n ? s : s.Substring(s.Length - n);
        }
    }
}
