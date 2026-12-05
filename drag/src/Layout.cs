using System;
using System.Collections.Generic;
using System.IO;
using System.Web.Script.Serialization;

namespace BorgesAndroid.Drag {
    // Where borges-android keeps its files on this PC (docs/arquitetura.md), found the way server/lib/config.mjs finds them.
    public static class Layout {
        // BORGES_ANDROID_HOME, else %USERPROFILE%\.borges-android.
        public static string DefaultHome(Func<string, string> env) {
            string home = Text(env("BORGES_ANDROID_HOME"));
            if (home.Length > 0) return home;
            string profile = Text(env("USERPROFILE"));
            if (profile.Length == 0) profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            return Path.Combine(profile, ".borges-android");
        }

        // The default folder in the profile Windows itself reports, for when the folder asked for is not a valid path.
        public static string FallbackHome() {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".borges-android");
        }

        // BORGES_ANDROID_CONFIG, else <home>\config.json.
        public static string ConfigFile(string home, Func<string, string> env) {
            string file = Text(env("BORGES_ANDROID_CONFIG"));
            return file.Length > 0 ? file : Path.Combine(home, "config.json");
        }

        // A test copy logs to a file of its own, so two copies never write the same file.
        public static string LogFile(string home, bool test) {
            return Path.Combine(home, "logs", test ? "drag-test.log" : "drag.log");
        }

        // The adb the installer downloads.
        public static string BundledAdb(string home) {
            return Path.Combine(home, "tools", "platform-tools", "adb.exe");
        }

        public static string Text(string s) {
            return s == null ? "" : s.Trim();
        }
    }

    // Which adb.exe to run, in the order server/lib/config.mjs (resolveTool) uses: BORGES_ADB, then config.json's "adb"
    // when that file exists, then <home>\tools\platform-tools\adb.exe, then adb from the PATH. Every part of
    // borges-android runs the same adb: an adb of another version, like the older copy some camera and virtual-screen
    // apps ship, kills the adb server that all the other programs share.
    public sealed class AdbFinder {
        public Func<string, string> Env = Environment.GetEnvironmentVariable;
        public Func<string, bool> Exists = File.Exists;
        public Func<string, string> Read = File.ReadAllText;
        readonly string home;

        public AdbFinder(string home) {
            this.home = home;
        }

        // problem: why config.json could not be read, or null. The search goes on without it.
        public string Find(out string problem) {
            problem = null;
            string fromEnv = Layout.Text(Env("BORGES_ADB"));
            if (fromEnv.Length > 0) return fromEnv;
            string configured = "";
            string config = Layout.ConfigFile(home, Env);
            if (Exists(config)) {
                try {
                    configured = FromConfig(Read(config));
                } catch (ArgumentException e) {
                    problem = Unread(config, e);
                } catch (IOException e) {
                    problem = Unread(config, e);
                } catch (UnauthorizedAccessException e) {
                    problem = Unread(config, e);
                }
            }
            if (configured.Length > 0 && Exists(configured)) return configured;
            string bundled = Layout.BundledAdb(home);
            return Exists(bundled) ? bundled : "adb";
        }

        // config.json's top-level "adb", trimmed, or "" when it has none. ArgumentException when the text is not JSON.
        public static string FromConfig(string json) {
            var root = new JavaScriptSerializer().DeserializeObject((json ?? "").TrimStart('﻿')) as IDictionary<string, object>;
            object value;
            if (root == null || !root.TryGetValue("adb", out value)) return "";
            return Layout.Text(value as string);
        }

        static string Unread(string config, Exception e) {
            return "não deu para ler " + config + " (" + e.Message + "); o adb vem do padrão";
        }
    }
}
