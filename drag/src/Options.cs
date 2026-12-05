using System;
using System.Collections.Generic;
using System.IO;

namespace BorgesAndroid.Drag {
    // drag.exe [--home <dir>] [--serial <adb id>] [--folder <phone folder>]
    // --home is the borges-android folder (default: BORGES_ANDROID_HOME, else %USERPROFILE%\.borges-android).
    // --serial and --folder make a test copy: only that phone's windows, and that folder instead of scrcpy's push
    // folder. --pasta is the old name of --folder.
    public sealed class Options {
        const string BaseName = @"Local\BorgesAndroid.Drag";

        public string Home;
        public string Folder;
        public string Serial;
        public string Error; // what was wrong with the command line, or null

        public bool IsTest {
            get { return Folder != null || Serial != null; }
        }

        // The single-copy mutex and the exit event (docs/arquitetura.md). A test copy has its own, so it never blocks or
        // stops the normal one.
        public string MutexName {
            get { return IsTest ? BaseName + ".Test" : BaseName; }
        }

        public string ExitEventName {
            get { return MutexName + ".Exit"; }
        }

        // Never throws: a bad command line comes back in Error, with Home set all the same, so the error can be logged.
        public static Options Parse(IList<string> args, Func<string, string> env) {
            var o = new Options();
            string home = null;
            for (int i = 0; i < args.Count; i++) {
                string a = args[i];
                if (a != "--home" && a != "--serial" && a != "--folder" && a != "--pasta") {
                    o.Fail("opção desconhecida: " + a);
                } else if (i + 1 >= args.Count || args[i + 1].Trim().Length == 0) {
                    o.Fail(a + " sem valor");
                    i++;
                } else {
                    string value = args[++i];
                    if (a == "--home") home = value;
                    else if (a == "--serial") o.Serial = value;
                    else o.Folder = value;
                }
            }
            string wanted = home ?? Layout.DefaultHome(env);
            o.Home = FullPath(wanted);
            if (o.Home == null) {
                o.Fail("pasta inválida: " + wanted);
                o.Home = Layout.FallbackHome();
            }
            return o;
        }

        void Fail(string message) {
            if (Error == null) Error = message;
        }

        static string FullPath(string path) {
            try {
                return Path.GetFullPath(path);
            } catch (ArgumentException) {
                return null;
            } catch (NotSupportedException) {
                return null;
            } catch (PathTooLongException) {
                return null;
            }
        }
    }
}
