using System;
using System.Threading;

namespace BorgesAndroid.Drag {
    static class Program {
        // One normal copy runs per Windows session; the scheduled task starts it with --home. A copy started with
        // --serial or --folder is a test copy: it has Windows names of its own, so it runs beside the normal one, and it
        // watches only that phone's windows and that folder.
        static int Main(string[] args) {
            Options options = Options.Parse(args, Environment.GetEnvironmentVariable);
            Log.Open(Layout.LogFile(options.Home, options.IsTest));
            if (options.Error != null) {
                Log.Error(options.Error);
                return 2;
            }
            bool mine;
            using (var single = new Mutex(true, options.MutexName, out mine)) {
                if (!mine) return 0;
                using (var quit = new EventWaitHandle(false, EventResetMode.ManualReset, options.ExitEventName)) {
                    // The event lives on while anyone holds it open, and may still be set from the last copy's exit.
                    quit.Reset();
                    AppDomain.CurrentDomain.UnhandledException += (s, e) => Log.Error("fim inesperado: " + e.ExceptionObject);
                    Log.Info("início" + (args.Length > 0 ? " " + string.Join(" ", args) : ""));
                    new Watcher(options).Run(quit);
                    Log.Info("fim");
                }
                single.ReleaseMutex();
            }
            return 0;
        }
    }
}
