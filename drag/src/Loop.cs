using System;
using System.Threading;

namespace BorgesAndroid.Drag {
    public static class Loop {
        // Runs step now and then every ms until quit is set. A step that throws goes to onError and the loop goes on.
        public static void Every(Action step, WaitHandle quit, int ms, Action<Exception> onError) {
            do {
                try { step(); } catch (Exception e) { onError(e); }
            } while (!quit.WaitOne(ms));
        }
    }
}
